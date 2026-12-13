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
 * Discreet Owner Curator Authentication Modal (hidden from regular visitors —
 * triggered via subtle key icon or `Ctrl + Shift + M`).
 */
export function openCuratorAuthModal(
  auth: CuratorAuthState,
  lang: 0 | 1,
  onAuthChange: (next: CuratorAuthState) => void
): void {
  document.getElementById('sloth-curator-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sloth-curator-modal';
  overlay.className = 'bg3-modal-overlay';

  const localAvailable = isLocalDevHost();

  overlay.innerHTML = `
    <div class="bg3-modal-card" role="dialog" aria-modal="true">
      <div class="bg3-modal-head">
        <div>
          <div class="bg3-modal-eyebrow">${lang === 1 ? 'REPOSITORY CURATOR' : '仓库策展管理'}</div>
          <h3>${lang === 1 ? 'Owner Archive Access' : '仓库所有者验证'}</h3>
        </div>
        <button type="button" class="bg3-modal-close" data-close>✕</button>
      </div>
      <div class="bg3-modal-body">
        ${
          auth.enabled
            ? `
            <div class="curator-status-box is-ok">
              <span>✓ ${
                auth.mode === 'local'
                  ? lang === 1
                    ? 'Local Dev Curator Active (writes to public/)'
                    : '本地开发策展模式已开启（直接写入 public/）'
                  : lang === 1
                    ? `Verified GitHub Owner: @${escapeHtml(auth.login || auth.repoOwner)}`
                    : `已通过 GitHub 仓库写权限验证：@${escapeHtml(auth.login || auth.repoOwner)}`
              }</span>
            </div>
            <p class="bg3-modal-hint">
              ${
                lang === 1
                  ? 'You can now upload PDF / image / SVG / MusicXML scores and drag-reorder scores inside any opened composer book.'
                  : '现在打开任意作曲家典籍，即可在右侧谱例列点击「+ 上传谱例」或拖拽调整谱例展示顺序。'
              }
            </p>
            <div class="bg3-modal-actions">
              <button type="button" class="bg3-btn-ghost" data-signout>${lang === 1 ? 'Sign Out' : '退出管理模式'}</button>
              <button type="button" class="bg3-btn-gold" data-close>${lang === 1 ? 'Done' : '完成'}</button>
            </div>
          `
            : `
            <p class="bg3-modal-hint">
              ${
                lang === 1
                  ? 'Visitors browse read-only. Enter a GitHub Fine-Grained PAT with Contents: Read & Write permission on BesTLP/sloth-music-library (stored only in your browser localStorage).'
                  : '访客默认仅可浏览与下载。仓库所有者请输入具有 BesTLP/sloth-music-library 仓库写入权限（Contents: Read and write）的 GitHub Fine-Grained Token（仅保存在您的本地浏览器）。'
              }
            </p>
            <label class="bg3-field">
              <span>GitHub Fine-Grained PAT</span>
              <input type="password" id="curator-pat-input" placeholder="github_pat_..." autocomplete="off" />
            </label>
            <div id="curator-auth-err" class="bg3-modal-err" hidden></div>
            <div class="bg3-modal-actions">
              ${
                localAvailable
                  ? `<button type="button" class="bg3-btn-ghost" data-local>${lang === 1 ? 'Local Dev Mode' : '启用本地开发写入'}</button>`
                  : ''
              }
              <button type="button" class="bg3-btn-gold" data-verify>${lang === 1 ? 'Verify & Unlock' : '验证并开启管理'}</button>
            </div>
          `
        }
      </div>
    </div>
  `;

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).closest('[data-close]')) {
      close();
    }
  });

  overlay.querySelector('[data-signout]')?.addEventListener('click', () => {
    const next = signOutCurator();
    onAuthChange(next);
    close();
  });

  overlay.querySelector('[data-local]')?.addEventListener('click', () => {
    const next = enableLocalDevCurator();
    onAuthChange(next);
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
 * Owner-only Score Upload Modal (supports Image, Multi-Page PDF with automatic Page-1 Cover
 * generation, SVG, and MusicXML/MuseScore files!).
 */
export function openScoreUploadModal(
  composer: ComposerProfile,
  lang: 0 | 1,
  onSubmit: (result: ScoreUploadFormResult) => Promise<void>
): void {
  document.getElementById('sloth-upload-modal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'sloth-upload-modal';
  overlay.className = 'bg3-modal-overlay';

  let selectedFile: File | null = null;
  let detectedFormat: ScoreFormat = 'image';
  let coverDataUrl = '';

  overlay.innerHTML = `
    <div class="bg3-modal-card bg3-modal-wide" role="dialog" aria-modal="true">
      <div class="bg3-modal-head">
        <div>
          <div class="bg3-modal-eyebrow">${escapeHtml(composer.name[lang] || composer.name[0])}  ·  ${composer.lifespanLabel}</div>
          <h3>${lang === 1 ? 'Upload Score Analysis' : '上传新谱例分析'}</h3>
        </div>
        <button type="button" class="bg3-modal-close" data-close>✕</button>
      </div>
      <div class="bg3-modal-body">
        <div class="upload-dropzone" id="upload-dropzone">
          <input type="file" id="upload-file-input" accept=".pdf,.png,.jpg,.jpeg,.webp,.svg,.musicxml,.xml,.mxl,.mscz" hidden />
          <div class="upload-preview-wrap" id="upload-preview-wrap" hidden>
            <img id="upload-cover-preview" alt="Cover preview" />
            <span class="upload-preview-badge" id="upload-format-badge">HD</span>
          </div>
          <div class="upload-drop-copy" id="upload-drop-copy">
            <strong>${lang === 1 ? 'Drop PDF, Image, SVG, or MusicXML score here' : '点击选择或拖拽谱例文件（PDF / 高清图片 / SVG / MusicXML）'}</strong>
            <span>${lang === 1 ? 'Page 1 is automatically extracted as the default cover thumbnail' : 'PDF 与图片将自动抽取第一页作为谱例默认封面'}</span>
          </div>
        </div>

        <div class="bg3-form-grid">
          <label class="bg3-field">
            <span>${lang === 1 ? 'Title (Chinese)' : '谱例标题（中文）*'}</span>
            <input type="text" id="up-title-cn" placeholder="例：钢琴变奏曲 Op. 27 第二乐章" />
          </label>
          <label class="bg3-field">
            <span>${lang === 1 ? 'Title (English)' : '谱例标题（英文）'}</span>
            <input type="text" id="up-title-en" placeholder="e.g. Variations for Piano, Op. 27 — II" />
          </label>
          <label class="bg3-field">
            <span>${lang === 1 ? 'Subtitle / Movement' : '副标题 / 乐章或体系说明'}</span>
            <input type="text" id="up-sub-cn" placeholder="例：极快地 · 十二音镜像对称分析" />
          </label>
          <label class="bg3-field">
            <span>${lang === 1 ? 'Year / Opus' : '年代 / 作品号'}</span>
            <input type="text" id="up-year" placeholder="例：1936 年 · Op. 27" />
          </label>
        </div>

        <label class="bg3-field">
          <span>${lang === 1 ? 'Tags (comma separated)' : '分析标签（逗号分隔）'}</span>
          <input type="text" id="up-tags" placeholder="十二音序列, 镜像对称, 曲式分析" />
        </label>

        <label class="bg3-field">
          <span>${lang === 1 ? 'Analytical Notes' : '谱例分析手记（展示于翻开后的右侧页）'}</span>
          <textarea id="up-analysis" rows="3" placeholder="输入对该谱例和声、序列或曲式结构的分析导读..."></textarea>
        </label>

        <div id="upload-err" class="bg3-modal-err" hidden></div>

        <div class="bg3-modal-actions">
          <button type="button" class="bg3-btn-ghost" data-close>${lang === 1 ? 'Cancel' : '取消'}</button>
          <button type="button" class="bg3-btn-gold" id="upload-submit-btn" disabled>${lang === 1 ? 'Publish Score' : '发布谱例至典藏'}</button>
        </div>
      </div>
    </div>
  `;

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).closest('[data-close]')) {
      close();
    }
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
    if (!titleCnInput.value.trim()) {
      titleCnInput.value = cleanStem;
    }

    dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${(file.size / 1024).toFixed(0)} KB · ${
      lang === 1 ? 'Generating first-page cover…' : '正在抽取第一页作为封面…'
    }</span>`;

    try {
      if (detectedFormat === 'pdf') {
        const res = await extractPdfFirstPageCover(file);
        coverDataUrl = res.dataUrl;
        previewImg.src = coverDataUrl;
        previewWrap.hidden = false;
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>PDF · ${res.pageCount} ${
          lang === 1 ? 'pages · Page 1 set as default cover' : '页 · 已自动截取第 1 页作封面'
        }</span>`;
      } else if (detectedFormat === 'image' || detectedFormat === 'svg') {
        coverDataUrl = await extractImageCoverThumbnail(file);
        if (coverDataUrl) {
          previewImg.src = coverDataUrl;
          previewWrap.hidden = false;
        }
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${(file.size / 1024).toFixed(0)} KB · ${
          lang === 1 ? 'Ready to publish' : '封面已自动生成，随时可发布'
        }</span>`;
      } else {
        coverDataUrl = '';
        previewWrap.hidden = true;
        dropCopy.innerHTML = `<strong>${escapeHtml(file.name)}</strong><span>${detectedFormat.toUpperCase()} · ${
          lang === 1 ? 'Interactive score ready' : '结构化乐谱文件已就绪'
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
      errEl.textContent = lang === 1 ? 'Please enter a score title.' : '请填写谱例标题。';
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
      submitBtn.textContent = lang === 1 ? 'Publish Score' : '发布谱例至典藏';
    }
  });

  document.body.appendChild(overlay);
}
