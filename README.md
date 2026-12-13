# 树懒音乐研习室 · Cycles 3D 古典音乐书房

**Sloth Music Studio — Photorealistic 3D Classical Music Library & Interactive Score Reader**

> **在线体验 Web Demo**：[https://bestlp.github.io/sloth-music-library/](https://bestlp.github.io/sloth-music-library/)

一座面向古典音乐谱例分析与西方音乐史研习的写实 3D 核桃木书房。完整收录中世纪至二十世纪 6 大时代共 **96 部古典谱例**、**38 讲音乐史课件（支持导出 `.pptx`）**、**12 份矢量 SVG 谱例与钢琴示范音频**及 **29 幅典藏艺术画作**。

## 核心亮点

- **Cycles 级写实 3D 核桃木书墙**：采用 Poly Haven 真实扫描 PBR 核桃木、皮革、亚麻织物与拉丝黄铜贴图、`wooden_lounge` 暖光 HDRI、午后斜射窗棂软阴影与 `N8AO` 缝隙环境光遮蔽，并内置按需开启的 **WebGPU Cycles 路径追踪精渲** 模式。
- **6 部件物理精装书与零间隙斜靠力学**：每本书具备独立高度、厚度、景深、倒角硬壳书板、圆弧书脊、上下领口竹节脊、凹面书芯与织纹堵头布，支持在同年代书格内**直接 3D 拖拽重排顺序**并实时零间隙重新求解落位。
- **统一单书 3D 一镜到底开书 + 微信读书同款仿真翻页**：点击任意书籍直接由原书位抽出、飞至眼前并由硬壳轴铰链翻开封面；内页采用指尖锁角 3D 圆柱对折仿真翻页（支持点击与按下拖拽），书页内**钢琴试听、原谱出处、同年代推荐谱例与 PPTX 下载均可直接点击**。

## 本地运行

```bash
npm install --legacy-peer-deps
npm run dev
```

## 生产构建与 GitHub Pages 自动部署

仓库已内置 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)，推送到 `main` 分支并在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions** 后，即可自动构建并发布在线 Web Demo。
