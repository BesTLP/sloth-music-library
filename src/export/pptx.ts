import type { Bilingual, LessonRecord } from '../types';

const MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function archiveZip(files: Record<string, string>): Blob {
  const encoder = new TextEncoder();
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];

  const push = (bytes: number, ...values: (number | [number])[]) => {
    const b = new Uint8Array(bytes);
    const v = new DataView(b.buffer);
    let i = 0;
    for (const n of values) {
      if (Array.isArray(n)) {
        v.setUint32(i, n[0], true);
        i += 4;
      } else {
        v.setUint16(i, n, true);
        i += 2;
      }
    }
    return b;
  };

  let offset = 0;
  let length = 0;

  for (const [file, xml] of Object.entries(files)) {
    const name = encoder.encode(file);
    const data = encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
    let crc = 0xffffffff;
    for (const b of data) {
      crc ^= b;
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const common: (number | [number])[] = [20, 2048, 0, 0, 33, [~crc], [data.length], [data.length], name.length, 0];
    body.push(push(30, [0x04034b50], ...common), name, data);
    directory.push(push(46, [0x02014b50], 20, ...common, 0, 0, 0, [0], [offset]), name);
    offset += 30 + name.length + data.length;
    length += 46 + name.length;
  }

  const count = directory.length / 2;
  return new Blob(
    [...(body as BlobPart[]), ...(directory as BlobPart[]), push(22, [0x06054b50], 0, 0, count, count, [length], [offset], 0) as BlobPart],
    { type: MIME }
  );
}

const clean = (s: unknown) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const root = 'http://schemas.openxmlformats.org/';
const relNS = root + 'officeDocument/2006/relationships';
const xmlns = `xmlns:p="${root}presentationml/2006/main" xmlns:a="${root}drawingml/2006/main" xmlns:r="${relNS}"`;
const rels = (...list: [string, string][]) =>
  `<Relationships xmlns="${root}package/2006/relationships">${list
    .map(
      ([type, url], i) =>
        `<Relationship Id="rId${i + 1}" Type="${relNS}/${type}" Target="${clean(url)}"${
          type === 'hyperlink' ? ' TargetMode="External"' : ''
        }/>`
    )
    .join('')}</Relationships>`;
const unit = (n: number) => Math.round(n * 12700);
const colorXml = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const bgXml = (c: string) => `<p:bg><p:bgPr>${colorXml(c)}</p:bgPr></p:bg>`;
const palette = {
  dk1: '23443D',
  lt1: 'FFFFFF',
  dk2: '355448',
  lt2: 'FBFBF3',
  accent1: '245A4D',
  accent2: 'D89B4F',
  accent3: '3A5651',
  accent4: '4B596A',
  accent5: '9B5635',
  accent6: '896F46',
  hlink: '895824',
  folHlink: '71332F',
};
const ff = '<a:latin typeface="Georgia"/><a:ea typeface="Songti SC"/><a:cs typeface="Times New Roman"/>';
const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const theme = `<a:theme xmlns:a="${root}drawingml/2006/main" name="Sloth Music Studio"><a:themeElements><a:clrScheme name="Library">${Object.entries(
  palette
)
  .map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`)
  .join('')}</a:clrScheme><a:fontScheme name="Studio"><a:majorFont>${ff}</a:majorFont><a:minorFont>${ff}</a:minorFont></a:fontScheme><a:fmtScheme name="Studio"><a:fillStyleLst>${fill.repeat(
  3
)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050]
  .map((w) => `<a:ln w="${w}">${fill}<a:prstDash val="solid"/></a:ln>`)
  .join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(
  3
)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const map = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const tree = (shapes: string) =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`;
const master = `<p:sldMaster ${xmlns}><p:cSld>${bgXml(palette.lt2)}${tree(
  ''
)}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
const layout = `<p:sldLayout ${xmlns} type="blank" preserve="1"><p:cSld name="Blank">${tree('')}</p:cSld>${map}</p:sldLayout>`;

export function exportLessonPptx(lesson: LessonRecord, lang: 0 | 1): Blob {
  const L = lang === 1 ? 1 : 0;
  const pick = (pair: Bilingual | string) => (Array.isArray(pair) ? pair[L] || pair[0] : pair);
  const locale = L ? 'en-US' : 'zh-CN';
  const slides: (null | [Bilingual, Bilingual])[] = [null, ...lesson.slides];

  const files: Record<string, string> = {
    '_rels/.rels': rels(['officeDocument', 'ppt/presentation.xml']),
    'ppt/theme/theme1.xml': theme,
    'ppt/slideMasters/slideMaster1.xml': master,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels(
      ['slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['theme', '../theme/theme1.xml']
    ),
    'ppt/slideLayouts/slideLayout1.xml': layout,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels(['slideMaster', '../slideMasters/slideMaster1.xml']),
    'ppt/presentation.xml': `<p:presentation ${xmlns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
      .join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels(
      ['slideMaster', 'slideMasters/slideMaster1.xml'],
      ...slides.map((_, i): [string, string] => ['slide', 'slides/slide' + (i + 1) + '.xml'])
    ),
  };

  const overrides: [string, string][] = [
    ['presentation', 'presentation.main'],
    ['theme/theme1', 'theme'],
    ['slideMasters/slideMaster1', 'slideMaster'],
    ['slideLayouts/slideLayout1', 'slideLayout'],
    ...slides.map((_, i): [string, string] => ['slides/slide' + (i + 1), 'slide']),
  ];
  files['[Content_Types].xml'] = `<Types xmlns="${root}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides
    .map(
      ([file, t]) =>
        `<Override PartName="/ppt/${file}.xml" ContentType="application/vnd.openxmlformats-officedocument.${
          t === 'theme' ? 'theme' : 'presentationml.' + t
        }+xml"/>`
    )
    .join('')}</Types>`;

  const era: Bilingual = [
    ['中世纪', 'Medieval'],
    ['文艺复兴', 'Renaissance'],
    ['巴洛克', 'Baroque'],
    ['古典主义', 'Classical'],
    ['浪漫主义', 'Romantic'],
    ['二十世纪', '20th century'],
  ][lesson.era] as Bilingual;

  const topic = pick(lesson.title);
  const studio = L ? 'Sloth Music Studio' : '树懒音乐研习室';
  const number = L ? 'Lecture ' + lesson.id : '第 ' + lesson.id + ' 讲';
  const lectures = L ? 'Music History' : '西方音乐史';
  const ref = (lesson.refs || []).filter((r) => /^https?:\/\//i.test(r[2]));
  const gold = 'FCE8B1', wine = '235948', amber = '466657', ink = '254439';
  const width = (s: string) =>
    [...s].reduce((v, c) => v + (/[^\u0000-\u02af]/.test(c) ? 1 : /[ilf ,.'!]/.test(c) ? 0.35 : 0.625), 0);

  slides.forEach((pair, index) => {
    let seq = 1;
    let content = '';
    const links: [string, string][] = [['slideLayout', '../slideLayouts/slideLayout1.xml']];
    const shape = (
      x: number,
      y: number,
      w: number,
      h: number,
      name: string,
      background: string | null,
      outline?: [string, number] | null,
      text = ''
    ) => {
      content += `<p:sp><p:nvSpPr><p:cNvPr id="${++seq}" name="${name}"/><p:cNvSpPr${
        text ? ' txBox="1"' : ''
      }/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${unit(x)}" y="${unit(y)}"/><a:ext cx="${unit(w)}" cy="${unit(
        h
      )}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${
        background ? colorXml(background) : '<a:noFill/>'
      }${outline ? `<a:ln w="${unit(outline[1])}">${colorXml(outline[0])}</a:ln>` : '<a:ln><a:noFill/></a:ln>'}</p:spPr>${text}</p:sp>`;
    };
    const rule = (x: number, y: number, w: number, c: string, h = 0.65) => shape(x, y, w, h, 'Rule', c);
    const type = (
      name: string,
      s: string,
      x: number,
      y: number,
      w: number,
      h: number,
      size: number,
      c: string,
      align = 'l',
      url: string | null = null,
      body = false
    ) => {
      const link = url ? `<a:hlinkClick r:id="rId${links.push(['hyperlink', url])}"/>` : '';
      const anchor = body ? 't' : 'ctr';
      const leading = body ? (L ? 135000 : 155000) : 107000;
      const font = body ? size : Math.min(size, Math.max(size * 0.72, (w / Math.max(1, width(s))) * 0.97));
      const text = `<p:txBody><a:bodyPr anchor="${anchor}" lIns="0" rIns="0" tIns="0" bIns="0" wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="${align}"><a:lnSpc><a:spcPct val="${leading}"/></a:lnSpc><a:buNone/></a:pPr><a:r><a:rPr lang="${locale}" sz="${Math.round(
        font * 100
      )}"${url ? ' u="sng"' : ''}>${colorXml(c)}${ff}${link}</a:rPr><a:t>${clean(s)}</a:t></a:r></a:p></p:txBody>`;
      shape(x, y, w, h, name, null, null, text);
    };

    if (!index) {
      shape(24, 24, 912, 492, 'Outer frame', null, [gold, 1.05]);
      shape(30, 30, 900, 480, 'Inner frame', null, ['B28B5C', 0.45]);
      type('Studio', studio, 90, 54, 780, 38, 16, gold, 'ctr');
      type('Collection', lectures + '    /    ' + pick(era) + '    /    ' + number, 90, 145, 780, 38, 18, gold, 'ctr');
      rule(437, 204, 86, gold);
      type('Title', topic, 69, 215, 822, 102, L ? 36 : 44, 'FFF1CB', 'ctr');
      type('Subtitle', lesson.title[1 - L], 83, 318, 794, 62, L ? 22 : 21, gold, 'ctr');
      rule(402, 451, 156, gold);
    } else if (pair) {
      const [heading, copy] = pair.map(pick);
      type('Lecture', number + '    /    ' + topic, 62, 27, 730, 33, 15, amber);
      type('Page', String(index).padStart(2, '0') + '   /   ' + String(slides.length - 1).padStart(2, '0'), 795, 27, 103, 33, 15, amber, 'r');
      rule(62, 75, 836, 'B99357');
      type('Heading', heading, 82, 112, 796, 81, L ? 36 : 38, wine);
      rule(82, 213, 61, 'B58A45', 1.55);
      const size = Math.min(L ? 24 : 25, Math.max(17, Math.sqrt((762 * 182) / (Math.max(1, width(copy)) * (L ? 1.72 : 2.05)))));
      type('Body', copy, 82, 236, 789, 202, size, ink, 'l', null, true);
      rule(62, 465, 836, 'B99357');
      type('Studio', studio, 62, 476, 220, 36, 14, amber);
      const sources = ref.filter((_, i) => i % (slides.length - 1) === index - 1);
      sources.slice(0, 2).forEach((r, j) => {
        const n = Math.min(2, sources.length);
        const w = 600 / n;
        type('Reference', pick([r[0], r[1]]), 298 + w * j, 476, w, 36, 13, amber, 'r', r[2]);
      });
    }
    files['ppt/slides/slide' + (index + 1) + '.xml'] = `<p:sld ${xmlns}><p:cSld>${bgXml(
      index ? 'FBFBF3' : wine
    )}${tree(content)}</p:cSld>${map}</p:sld>`;
    files['ppt/slides/_rels/slide' + (index + 1) + '.xml.rels'] = rels(...links);
  });

  return archiveZip(files);
}
