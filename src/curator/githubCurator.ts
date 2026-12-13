import type { CuratorAuthState, ScoresManifestData } from '../types';

const STORAGE_KEY = 'sloth_curator_auth_v2';
const REPO_OWNER = 'BesTLP';
const REPO_NAME = 'sloth-music-library';
const DEFAULT_BRANCH = 'main';

export interface CuratorFileUpload {
  /** Path relative to `public/`, e.g. `scores/webern/op27-ii.pdf` */
  relativePath: string;
  /** Pure base64 encoded bytes (without `data:...;base64,` prefix) */
  base64: string;
}

export function isLocalDevHost(): boolean {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

export function loadSavedCuratorAuth(): CuratorAuthState {
  const empty: CuratorAuthState = {
    enabled: false,
    mode: 'none',
    repoOwner: REPO_OWNER,
    repoName: REPO_NAME,
    branch: DEFAULT_BRANCH,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<CuratorAuthState>;
    if (parsed.mode === 'local' && isLocalDevHost()) {
      return { ...empty, enabled: true, mode: 'local', login: 'local-dev' };
    }
    if (parsed.mode === 'github' && parsed.token) {
      return {
        ...empty,
        enabled: true,
        mode: 'github',
        token: parsed.token,
        login: parsed.login || REPO_OWNER,
      };
    }
  } catch {
    // ignore storage errors
  }
  return empty;
}

export function saveCuratorAuth(state: CuratorAuthState): void {
  try {
    if (!state.enabled || state.mode === 'none') {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore
  }
}

export function signOutCurator(): CuratorAuthState {
  const empty: CuratorAuthState = {
    enabled: false,
    mode: 'none',
    repoOwner: REPO_OWNER,
    repoName: REPO_NAME,
    branch: DEFAULT_BRANCH,
  };
  saveCuratorAuth(empty);
  return empty;
}

export function enableLocalDevCurator(): CuratorAuthState {
  const state: CuratorAuthState = {
    enabled: true,
    mode: 'local',
    login: 'local-dev',
    repoOwner: REPO_OWNER,
    repoName: REPO_NAME,
    branch: DEFAULT_BRANCH,
  };
  saveCuratorAuth(state);
  return state;
}

/**
 * Verifies a GitHub Fine-Grained Personal Access Token directly against GitHub's API,
 * ensuring the token has `permissions.push === true` on `BesTLP/sloth-music-library`.
 */
export async function verifyGitHubCuratorToken(token: string): Promise<CuratorAuthState> {
  const clean = token.trim();
  if (!clean) throw new Error('Token cannot be empty');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${clean}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const repoRes = await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`, { headers });
  if (!repoRes.ok) {
    throw new Error(
      repoRes.status === 401
        ? 'GitHub Token 无效或已过期 (401)'
        : `无法访问仓库 ${REPO_OWNER}/${REPO_NAME} (${repoRes.status})`
    );
  }
  const repoData = (await repoRes.json()) as {
    permissions?: { push?: boolean; admin?: boolean };
    default_branch?: string;
  };
  if (!repoData.permissions?.push && !repoData.permissions?.admin) {
    throw new Error('该 Token 仅具有只读权限，需要具备仓库写入权限 (Contents: Read and write)');
  }

  let login = REPO_OWNER;
  try {
    const userRes = await fetch('https://api.github.com/user', { headers });
    if (userRes.ok) {
      const userData = (await userRes.json()) as { login?: string };
      if (userData.login) login = userData.login;
    }
  } catch {
    // ignore optional username lookup
  }

  const state: CuratorAuthState = {
    enabled: true,
    mode: 'github',
    token: clean,
    login,
    repoOwner: REPO_OWNER,
    repoName: REPO_NAME,
    branch: repoData.default_branch || DEFAULT_BRANCH,
  };
  saveCuratorAuth(state);
  return state;
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/**
 * Atomically publishes new score files and updated `public/data/scores-manifest.json`
 * either to the local Vite dev server (localhost) or straight to `main` via GitHub Git Data API.
 */
export async function publishCuratorChanges(
  auth: CuratorAuthState,
  manifest: ScoresManifestData,
  files: CuratorFileUpload[],
  commitMessage: string
): Promise<{ ok: boolean; commitSha?: string; message: string }> {
  if (!auth.enabled || auth.mode === 'none') {
    throw new Error('Not signed in as repository curator');
  }

  const stampedManifest: ScoresManifestData = {
    ...manifest,
    updatedAt: new Date().toISOString(),
  };

  if (auth.mode === 'local') {
    const res = await fetch('/__local_curator/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifest: stampedManifest,
        files,
      }),
    });
    if (!res.ok) {
      throw new Error(`本地保存失败 (${res.status})`);
    }
    return { ok: true, message: '已同步写入本地 public/ 目录' };
  }

  // GitHub Git Data API atomic multi-file commit
  if (!auth.token) throw new Error('Missing GitHub token');
  const apiBase = `https://api.github.com/repos/${auth.repoOwner}/${auth.repoName}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  // 1. Current branch ref
  const refRes = await fetch(`${apiBase}/git/ref/heads/${auth.branch}`, { headers });
  if (!refRes.ok) throw new Error(`获取分支 HEAD 失败 (${refRes.status})`);
  const refData = (await refRes.json()) as { object: { sha: string } };
  const headCommitSha = refData.object.sha;

  // 2. Current commit tree
  const commitRes = await fetch(`${apiBase}/git/commits/${headCommitSha}`, { headers });
  if (!commitRes.ok) throw new Error(`读取最新提交失败 (${commitRes.status})`);
  const commitData = (await commitRes.json()) as { tree: { sha: string } };
  const baseTreeSha = commitData.tree.sha;

  // 3. Upload blobs for every new asset + manifest JSON
  const treeItems: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = [];
  const allBlobs: { repoPath: string; base64: string }[] = [
    ...files.map((f) => ({
      repoPath: `public/${f.relativePath.replace(/^\/+/, '')}`,
      base64: f.base64,
    })),
    {
      repoPath: 'public/data/scores-manifest.json',
      base64: utf8ToBase64(JSON.stringify(stampedManifest, null, 2)),
    },
  ];

  for (const item of allBlobs) {
    const blobRes = await fetch(`${apiBase}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: item.base64, encoding: 'base64' }),
    });
    if (!blobRes.ok) throw new Error(`上传文件 ${item.repoPath} 失败 (${blobRes.status})`);
    const blobData = (await blobRes.json()) as { sha: string };
    treeItems.push({
      path: item.repoPath,
      mode: '100644',
      type: 'blob',
      sha: blobData.sha,
    });
  }

  // 4. Create new tree
  const treeRes = await fetch(`${apiBase}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
  });
  if (!treeRes.ok) throw new Error(`构建 Git Tree 失败 (${treeRes.status})`);
  const treeData = (await treeRes.json()) as { sha: string };

  // 5. Create commit
  const newCommitRes = await fetch(`${apiBase}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: commitMessage,
      tree: treeData.sha,
      parents: [headCommitSha],
    }),
  });
  if (!newCommitRes.ok) throw new Error(`创建 Commit 失败 (${newCommitRes.status})`);
  const newCommit = (await newCommitRes.json()) as { sha: string };

  // 6. Fast-forward branch ref
  const patchRes = await fetch(`${apiBase}/git/refs/heads/${auth.branch}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ sha: newCommit.sha }),
  });
  if (!patchRes.ok) throw new Error(`推送至 ${auth.branch} 失败 (${patchRes.status})`);

  return {
    ok: true,
    commitSha: newCommit.sha,
    message: '已提交至 GitHub，GitHub Pages 将于约 1 分钟内自动更新',
  };
}
