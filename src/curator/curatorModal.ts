import { ERAS, ERA_SPANS } from '../data/library';
import {
  extractImageCoverThumbnail,
  extractPdfFirstPageCover,
} from '../scores/scoreRendererRegistry';
import type { ComposerProfile, CuratorAuthState, ScoreFormat } from '../types';
import {
  enableLocalDevCurator,
  isLocalDevHost,
  signOutCurator,
  verifyGitHubCuratorToken,
} from './githubCurator';

export interface CreateComposerFormResult {
  nameCn: string;
  nameEn: string;
  shortCn: string;
  shortEn: string;
  era: number;
  birthYear: number;
  deathYear?: number;
}

export interface ScoreUploadFormResult {
  file: File;
  format: ScoreFormat;
  titleCn: string;
  titleEn: string;
  subtitleCn: string;
  subtitleEn: string;
  yearLabel: string;
  tags: string[];
  analysisCn: string;
  coverDataUrl: string;
}

const ERA_DEFAULT_YEAR = [1180, 1520, 1685, 1770, 1840, 1910];

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function detectFormatFromFile(file: File): ScoreFormat {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return 'pdf';
  if (name.endsWith('.svg') || file.type === 'image/svg+xml') return 'svg';
  if (name.endsWith('.musicxml') || name.endsWith('.xml') || name.endsWith('.mxl')) return 'musicxml';
  if (name.endsWith('.mscz') || name.endsWith('.mscx')) return 'mscz';
  return 'image';
}

/**
 * Discreet Repository Admin Authentication Modal (triggered by subtle key icon or Ctrl+Shift+M).
 */
export function openCuratorAuthModal(
  auth: CuratorAuthState,
  lang: 0 | 1,
  onAuthChange: (next: CuratorAuthState) => void
): void {
  document.getElementById('sloth-curator-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sloth-curator-modal';
  overlay.className = 'curator-modal-overlay';

  const localAvailable = isLocalDevHost();

  overlay.innerHTML = `
    <div class="curator-modal-card" role="dialog" aria-modal="true">
      <div class="curator-modal-head">
        <div>
          <div class="curator-modal-eyebrow">${lang === 1 ? 'REPOSITORY ADMIN' : '仓库管理员认证'}</div>
          <h3>${lang === 1 ? 'Curator Access' : '仓库管理员权限'}</h3>
        </div>
        <button type="button" class="curator-modal-close" data-close>✕</button>
      </div>
      <div class="curator-modal-body">
        ${
          auth.enabled
            ? `
            <div class="curator-status-pill">
              ✓ ${
                auth.mode === 'local'
                  ? lang === 1
                    ? 'Local Dev Admin Active (saves directly to public/)'
                    : '本地开发管理员已启用（直接写入 public/ 目录）'
                  : lang === 1
                    ? `Verified GitHub Admin: @${escapeHtml(auth.login || auth.repoOwner)}`
                    : `已验证 GitHub 仓库管理员：@${escapeHtml(auth.login || auth.repoOwner)}`
              }
            </div>
            <p class="curator-hint">
              ${
                lang === 1
                  ? 'Top-right now unlocks "+ New Composer" on the 3D ring and "+ Upload Score" inside any composer book.'
                  : '右上角已解锁：主书环可点击「+ 创建作曲家」，点开任意作曲家后右上角可点击「+ 上传谱例」。'
              }
            </p>
            <div class="curator-actions">
              <button type="button" class="curator-btn-ghost" data-signout>${lang === 1 ? 'Sign Out' : '退出管理模式'}</button>
              <button type="button" class="curator-btn-primary" data-close>${lang === 1 ? 'Done' : '完成'}</button>
            </div>
          `
            : `
            <p class="curator-hint">
              ${
                lang === 1
                  ? 'Visitors browse read-only. Enter a GitHub Fine-Grained Token with Contents: Read & Write permission on BesTLP/sloth-music-library (kept locally in your browser).'
                  : '普通访客默认只读浏览与下载。仓库管理员请输入具备 BesTLP/sloth-music-library 写入权限（Contents: Read and write）的 GitHub Fine-Grained Token。'
              }
            </p>
            <label class="curator-field">
              <span>GitHub Fine-Grained Token</span>
              <input type="password" id="curator-pat-input" placeholder="github_pat_..." autocomplete="off" />
            </label>
            <div id="curator-auth-err" class="curator-err" hidden></div>
            <div class="curator-actions">
              ${
                localAvailable
                  ? `<button type="button" class="curator-btn-ghost" data-local>${lang === 1 ? 'Local Dev Admin' : '本地开发免密启用'}</button>`
                  : ''
              }
              <button type="button" class="curator-btn-primary" data-verify>${lang === 1 ? 'Verify & Unlock' : '验证并开启管理'}</button>
            </div>
          `
        }
      </div>
    </div>
  `;

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).closest('[data-close]')) close();
  });

  overlay.querySelector('[data-signout]')?.addEventListener('click', () => {
    onAuthChange(signOutCurator());
    close();
  });

  overlay.querySelector('[data-local]')?.addEventListener('click', () => {
    onAuthChange(enableLocalDevCurator());
    close();
  });

  const verifyBtn = overlay.querySelector<HTMLButtonElement>('[data-verify]');
  verifyBtn?.addEventListener('click', async () => {
    const input = overlay.querySelector<HTMLInputElement>('#curator-pat-input');
    const errEl = overlay.querySelector<HTMLElement>('#curator-auth-err')!;
    const token = input?.value.trim() || '';
    if (!token) {
      errEl.hidden = false;
      errEl.textContent = lang === 1 ? 'Please enter your token.' : '请输入 GitHub Token。';
      return;
    }
    verifyBtn.disabled = true;
    verifyBtn.textContent = lang === 1 ? 'Verifying…' : '验证中…';
    errEl.hidden = true;
    try {
      const next = await verifyGitHubCuratorToken(token);
      onAuthChange(next);
      close();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err instanceof Error ? err.message : String(err);
      verifyBtn.disabled = false;
      verifyBtn.textContent = lang === 1 ? 'Verify & Unlock' : '验证并开启管理';
    }
  });

  document.body.appendChild(overlay);
}

/**
 * Admin-Only "Create Composer" Modal (triggered from top-right "+ 创建作曲家" on the 3D ring!).
 * Does NOT require portrait upload — automatically flags `portraitStatus: "pending-ai"` so AI
 * backfills the composer's portrait cleanly during upload/sync!
 */
export function openCreateComposerModal(
  lang: 0 | 1,
  onSubmit: (result: CreateComposerFormResult) => Promise<void>
): void {
  document.getElementById('sloth-create-composer-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sloth-create-composer-modal';
  overlay.className = 'curator-modal-overlay';

  let selectedEra = 4; // Default Romantic

  overlay.innerHTML = `
    <div class="curator-modal-card curator-modal-wide" role="dialog" aria-modal="true">
      <div class="curator-modal-head">
        <div>
          <div class="curator-modal-eyebrow">${lang === 1 ? 'CURATOR · NEW COMPOSER' : '仓库管理员 · 新建作曲家'}</div>
          <h3>${lang === 1 ? 'Create Composer Volume' : '创建作曲家'}</h3>
        </div>
        <button type="button" class="curator-modal-close" data-close>✕</button>
      </div>
      <div class="curator-modal-body">
        <div class="curator-field">
          <span>${lang === 1 ? 'Historical Period *' : '选择时期 *'}</span>
          <div class="curator-era-grid" id="cc-era-grid">
            ${ERAS.map(
              (era, idx) => `
              <button type="button" class="curator-era-chip ${idx === selectedEra ? 'is-active' : ''}" data-era="${idx}">
                <strong>${escapeHtml(era[lang])}</strong>
                <small>${ERA_SPANS[idx]}</small>
              </button>`
            ).join('')}
          </div>
        </div>

        <div class="curator-form-grid">
          <label class="curator-field">
            <span>${lang === 1 ? 'Composer Name (Chinese) *' : '作曲家中文名 *'}</span>
            <input type="text" id="cc-name-cn" placeholder="例：安东·布鲁克纳" />
          </label>
          <label class="curator-field">
            <span>${lang === 1 ? 'Composer Name (English)' : '作曲家英文名'}</span>
            <input type="text" id="cc-name-en" placeholder="e.g. Anton Bruckner" />
          </label>
          <label class="curator-field">
            <span>${lang === 1 ? 'Spine Short Name' : '书脊简称（选填）'}</span>
            <input type="text" id="cc-short-cn" placeholder="例：布鲁克纳（默认取姓名）" />
          </label>
          <div class="curator-year-pair">
            <label class="curator-field">
              <span>${lang === 1 ? 'Birth Year *' : '出生年份 *'}</span>
              <input type="number" id="cc-birth" value="${ERA_DEFAULT_YEAR[selectedEra]}" min="400" max="2026" />
            </label>
            <label class="curator-field">
              <span>${lang === 1 ? 'Death Year' : '逝世年份'}</span>
              <input type="number" id="cc-death" placeholder="选填" min="400" max="2026" />
            </label>
          </div>
        </div>

        <div class="curator-ai-portrait-note">
          <span>✦</span>
          <p>
            ${
              lang === 1
                ? 'No portrait upload needed — this composer will automatically be queued for AI portrait backfill (portraitStatus: pending-ai) while displaying a clean serif monogram medallion immediately.'
                : '头像无需手动上传：创建后将自动标记为待 AI 补齐（portraitStatus: pending-ai），书脊立即可先以极简姓氏徽章呈现在 3D 圆环上，后续由 AI 上传时自动补齐肖像。'
            }
          </p>
        </div>

        <div id="cc-err" class="curator-err" hidden></div>

        <div class="curator-actions">
          <button type="button" class="curator-btn-ghost" data-close>${lang === 1 ? 'Cancel' : '取消'}</button>
          <button type="button" class="curator-btn-primary" id="cc-submit">${lang === 1 ? 'Create Composer' : '创建并加入书环'}</button>
        </div>
      </div>
    </div>
  `;

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).closest('[data-close]')) close();
  });

  const birthInput = overlay.querySelector<HTMLInputElement>('#cc-birth')!;
  let userEditedBirth = false;
  birthInput.addEventListener('input', () => {
    userEditedBirth = true;
  });

  overlay.querySelectorAll<HTMLButtonElement>('#cc-era-grid .curator-era-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedEra = Number(btn.dataset.era);
      overlay
        .querySelectorAll('#cc-era-grid .curator-era-chip')
        .forEach((b) => b.classList.toggle('is-active', b === btn));
      if (!userEditedBirth) {
        birthInput.value = String(ERA_DEFAULT_YEAR[selectedEra] ?? 1800);
      }
    });
  });

  const submitBtn = overlay.querySelector<HTMLButtonElement>('#cc-submit')!;
  const errEl = overlay.querySelector<HTMLElement>('#cc-err')!;

  submitBtn.addEventListener('click', async () => {
    const nameCn = overlay.querySelector<HTMLInputElement>('#cc-name-cn')!.value.trim();
    const nameEn = overlay.querySelector<HTMLInputElement>('#cc-name-en')!.value.trim() || nameCn;
    const shortCnRaw = overlay.querySelector<HTMLInputElement>('#cc-short-cn')!.value.trim();
    const birthYear = Number(birthInput.value);
    const deathRaw = overlay.querySelector<HTMLInputElement>('#cc-death')!.value.trim();
    const deathYear = deathRaw ? Number(deathRaw) : undefined;

    if (!nameCn) {
      errEl.hidden = false;
      errEl.textContent = lang === 1 ? 'Please enter the composer name.' : '请填写作曲家姓名。';
      return;
    }
    if (!Number.isFinite(birthYear) || birthYear < 400 || birthYear > 2026) {
      errEl.hidden = false;
      errEl.textContent = lang === 1 ? 'Please enter a valid birth year.' : '请输入有效的出生年份。';
      return;
    }

    const shortCn = shortCnRaw || nameCn.split('·').pop() || nameCn;
    const shortEn = nameEn.split(/\s+/).pop() || nameEn;

    submitBtn.disabled = true;
    submitBtn.textContent = lang === 1 ? 'Creating…' : '正在创建…';
    errEl.hidden = true;
    try {
      await onSubmit({
        nameCn,
        nameEn,
        shortCn,
        shortEn,
        era: selectedEra,
        birthYear,
        deathYear: deathYear && Number.isFinite(deathYear) ? deathYear : undefined,
      });
      close();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err instanceof Error ? err.message : String(err);
      submitBtn.disabled = false;
      submitBtn.textContent = lang === 1 ? 'Create Composer' : '创建并加入书环';
    }
  });

  document.body.appendChild(overlay);
  setTimeout(() => overlay.querySelector<HTMLInputElement>('#cc-name-cn')?.focus(), 40);
}

/**
 * Admin-Only Score Upload Modal (triggered from top-right "+ 上传谱例" inside an opened composer!).
 * Supports PDF (auto-extracts Page 1 cover), MusicXML (.xml / .musicxml / .mxl / .mscz), Images, SVG.
 */
export function openScoreUploadModal(
  composer: ComposerProfile,
  lang: 0 | 1,
  onSubmit: (result: ScoreUploadFormResult) => Promise<void>
): void {
  document.getElementById('sloth-upload-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sloth-upload-modal';
  overlay.className = 'curator-modal-overlay';

  let selectedFile: File | null = null;
  let detectedFormat: ScoreFormat = 'image';
  let coverDataUrl = '';

  overlay.innerHTML = `
    <div class="curator-modal-card curator-modal-wide" role="dialog" aria-modal="true">
      <div class="curator-modal-head">
        <div>
          <div class="curator-modal-eyebrow">${escapeHtml(composer.name[lang] || composer.name[0])}  ·  ${composer.lifespanLabel}</div>
          <h3>${lang === 1 ? 'Upload Score Analysis' : '上传谱例分析'}</h3>
        </div>
        <button type="button" class="curator-modal-close" data-close>✕</button>
      </div>
      <div class="curator-modal-body">
        <div class="curator-dropzone" id="upload-dropzone">
          <input type="file" id="upload-file-input" accept=".pdf,.xml,.musicxml,.mxl,.mscz,.png,.jpg,.jpeg,.webp,.svg" hidden />
          <div class="curator-preview-wrap" id="upload-preview-wrap" hidden>
            <img id="upload-cover-preview" alt="Preview" />
            <span class="curator-preview-badge" id="upload-format-badge">IMG</span>
          </div>
          <div class="curator-drop-copy" id="upload-drop-copy">
            <strong>${lang === 1 ? 'Drop or select PDF, MusicXML (.xml/.mxl), Image, or SVG' : '点击选择或拖拽上传 PDF、XML / MusicXML、高清图片或 SVG'}</strong>
            <span>${lang === 1 ? 'PDF files automatically generate a cover from Page 1' : 'PDF 将自动截取第 1 页作为封面；支持多页翻阅与原谱下载'}</span>
          </div>
        </div>

        <div class="curator-form-grid">
          <label class="curator-field">
            <span>${lang === 1 ? 'Score Title (Chinese) *' : '谱例名称（中文）*'}</span>
            <input type="text" id="up-title-cn" placeholder="例：钢琴变奏曲 Op. 27 · 第二乐章" />
          </label>
          <label class="curator-field">
            <span>${lang === 1 ? 'Score Title (English)' : '谱例名称（英文）'}</span>
            <input type="text" id="up-title-en" placeholder="e.g. Variations for Piano, Op. 27 — II" />
          </label>
          <label class="curator-field">
            <span>${lang === 1 ? 'Subtitle / Movement' : '副标题 / 乐章说明'}</span>
            <input type="text" id="up-sub-cn" placeholder="例：极快地 · 二段体与镜像对称分析" />
          </label>
          <label class="curator-field">
            <span>${lang === 1 ? 'Year / Opus' : '年代 / 作品号'}</span>
            <input type="text" id="up-year" placeholder="例：1936 年 · Op. 27" />
          </label>
        </div>

        <label class="curator-field">
          <span>${lang === 1 ? 'Tags (comma separated)' : '分析标签（逗号分隔）'}</span>
          <input type="text" id="up-tags" placeholder="十二音序列, 镜像对称, 曲式分析" />
        </label>

        <label class="curator-field">
          <span>${lang === 1 ? 'Analytical Notes' : '谱例分析手记（展示于右侧伴读页）'}</span>
          <textarea id="up-analysis" rows="3" placeholder="输入对该谱例和声、序列或曲式结构的导读说明..."></textarea>
        </label>

        <div id="upload-err" class="curator-err" hidden></div>

        <div class="curator-actions">
          <button type="button" class="curator-btn-ghost" data-close>${lang === 1 ? 'Cancel' : '取消'}</button>
          <button type="button" class="curator-btn-primary" id="upload-submit-btn" disabled>${lang === 1 ? 'Publish Score' : '发布谱例'}</button>
        </div>
      </div>
    </div>
  `;

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).closest('[data-close]')) close();
  });

  const dropzone = overlay.querySelector<HTMLElement>('#upload-dropzone')!;
  const fileInput = overlay.querySelector<HTMLInputElement>('#upload-file-input')!;
  const previewWrap = overlay.querySelector<HTMLElement>('#upload-preview-wrap')!;
  const previewImg = overlay.querySelector<HTMLImageElement>('#upload-cover-preview')!;
  const badgeEl = overlay.querySelector<HTMLElement>('#upload-format-badge')!;
  const dropCopy = overlay.querySelector<HTMLElement>('#upload-drop-copy')!;
  const titleCnInput = overlay.querySelector<HTMLInputElement>('#up-title-cn')!;
  const submitBtn = overlay.querySelector<HTMLButtonElement>('#upload-submit-btn')!;
  const errEl = overlay.querySelector<HTMLElement>('#upload-err')!;

  const handleFile = async (file: File) => {
    selectedFile = file;
    detectedFormat = detectFormatFromFile(file);
    badgeEl.textContent = detectedFormat.toUpperCase();
    errEl.hidden = true;

    const cleanStem = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    if (!titleCnInput.value.trim()) titleCnInput.value = cleanStem;

    dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${(file.size / 1024).toFixed(0)} KB · ${
      lang === 1 ? 'Preparing preview…' : '正在解析文件…'
    }</span>`;

    try {
      if (detectedFormat === 'pdf') {
        const res = await extractPdfFirstPageCover(file);
        coverDataUrl = res.dataUrl;
        previewImg.src = coverDataUrl;
        previewWrap.hidden = false;
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>PDF · ${res.pageCount} ${
          lang === 1 ? 'pages · Page 1 cover ready' : '页 · 已自动截取第 1 页作封面'
        }</span>`;
      } else if (detectedFormat === 'image' || detectedFormat === 'svg') {
        coverDataUrl = await extractImageCoverThumbnail(file);
        if (coverDataUrl) {
          previewImg.src = coverDataUrl;
          previewWrap.hidden = false;
        }
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${(file.size / 1024).toFixed(0)} KB · ${
          lang === 1 ? 'Ready to publish' : '高清谱例已就绪'
        }</span>`;
      } else {
        coverDataUrl = '';
        previewWrap.hidden = true;
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${detectedFormat.toUpperCase()} · ${
          lang === 1 ? 'Interactive notation file ready' : 'XML / 乐谱工程文件已就绪'
        }</span>`;
      }
      submitBtn.disabled = false;
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err instanceof Error ? err.message : String(err);
      submitBtn.disabled = false;
    }
  };

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void handleFile(f);
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-over'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-over');
    const f = e.dataTransfer?.files?.[0];
    if (f) void handleFile(f);
  });

  submitBtn.addEventListener('click', async () => {
    if (!selectedFile) return;
    const titleCn = titleCnInput.value.trim();
    if (!titleCn) {
      errEl.hidden = false;
      errEl.textContent = lang === 1 ? 'Please enter a score title.' : '请填写谱例名称。';
      return;
    }
    const titleEn = overlay.querySelector<HTMLInputElement>('#up-title-en')!.value.trim() || titleCn;
    const subCn = overlay.querySelector<HTMLInputElement>('#up-sub-cn')!.value.trim();
    const yearVal = overlay.querySelector<HTMLInputElement>('#up-year')!.value.trim();
    const tagsRaw = overlay.querySelector<HTMLInputElement>('#up-tags')!.value.trim();
    const analysisCn = overlay.querySelector<HTMLTextAreaElement>('#up-analysis')!.value.trim();

    submitBtn.disabled = true;
    submitBtn.textContent = lang === 1 ? 'Publishing…' : '正在发布…';
    errEl.hidden = true;
    try {
      await onSubmit({
        file: selectedFile,
        format: detectedFormat,
        titleCn,
        titleEn,
        subtitleCn: subCn,
        subtitleEn: subCn,
        yearLabel: yearVal,
        tags: tagsRaw
          ? tagsRaw
              .split(/[,，、]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        analysisCn,
        coverDataUrl,
      });
      close();
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err instanceof Error ? err.message : String(err);
      submitBtn.disabled = false;
      submitBtn.textContent = lang === 1 ? 'Publish Score' : '发布谱例';
    }
  });

  document.body.appendChild(overlay);
}
