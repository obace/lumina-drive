<div align="center">

<img src="public/favicon.svg" width="64" height="64" alt="Lumina Drive Logo" />

# Lumina Drive

**基于 Cloudflare Workers + D1 的轻量多 S3 私人云盘**

支持对象存储聚合、预签名直链分发、永久图床外链、文件分享与 VPS 离线下载探针

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/obace/lumina-drive)

![Runtime](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white)
![Database](https://img.shields.io/badge/Database-Cloudflare%20D1-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![Theme](https://img.shields.io/badge/Theme-Minimal%20Mist%20Blue-3B6EA5?style=flat-square)
![License](https://img.shields.io/badge/License-ISC-blue?style=flat-square)

</div>

---

## 目录

- [功能特性](#功能特性)
- [界面预览](#界面预览)
- [架构概览](#架构概览)
- [快速部署](#快速部署)
  - [方式一：一键部署到 Cloudflare](#方式一一键部署到-cloudflare推荐)
  - [方式二：Wrangler CLI 部署](#方式二wrangler-cli-部署)
- [环境变量与密钥](#环境变量与密钥)
- [存储源配置](#存储源配置)
- [VPS 离线下载端接入](#vps-离线下载端接入)
- [路由概览](#路由概览)
- [目录结构](#目录结构)
- [开发与调试](#开发与调试)
- [安全说明](#安全说明)
- [许可证](#许可证)

---

## 功能特性

- **多存储聚合管理**
  - 兼容任意 S3 协议对象存储（Cloudflare R2、Railway Bucket、Oracle Cloud、Backblaze B2、MinIO 等）。
  - 支持多存储源添加、重命名、连通性测试、默认源设置与实时切换。
  - 提供 **Cloudflare R2 Token 一键接入**，自动创建/绑定存储桶（支持选择区域提示 `locationHint`）并配置 CORS。
- **零中转直链传输**
  - 上传、下载与预览全部使用 S3 预签名 URL 在客户端与对象存储之间直连，不消耗 Worker 流量。
  - 支持新建文件夹、拖拽上传、重命名、移动、批量删除、收藏、搜索与排序。
- **在线预览与分发**
  - 支持图片、视频、音频、PDF、**Markdown 富文本渲染**、**代码高亮 / JSON 格式化**、**CSV/TSV 表格预览**。
  - **在线编辑保存**：支持 `.md` / `.txt` / `.json` / `.csv` / 常见代码文件在浏览器内编辑（`Tab` 缩进、`Ctrl/Cmd + S` 保存），通过预签名 PUT 直写回 S3，零 Worker 流量中转。
  - **Office 在线阅读与编辑**：`.docx` / `.xlsx` / `.xls` 默认纯前端隐私本地解析，支持一键切换 Microsoft Office Online Viewer 高清排版；对接自建 **ONLYOFFICE Document Server** 后可开启完整版 Word / Excel / PPT 在线编辑并自动回调写回 S3。
  - **压缩包浏览与云端解压**：`.zip` 基于 HTTP Range 请求按需读取目录与单文件预览/下载；大包或 `.rar` / `.7z` / `.tar.*` / 加密包可一键下发给在线 VPS 节点解压回传并自动清理本地缓存。
  - **永久图床（`/i/:code`）**：生成固定短链并 302 跳转至内联预签名地址，内置 Markdown / HTML / BBCode 一键复制。
  - **独立分享页（`/s/:code`）**：支持提取码与过期时间控制，提供 IINA / PotPlayer / VLC 外部播放器直链调用与直链复制。
- **VPS 离线下载与实时探针**
  - 后台生成一键部署脚本，将任意 Debian/Ubuntu VPS 接入为下载节点（Aria2 + Rclone + FFmpeg）。
  - 支持磁力 / HTTP / HTTPS 任务推送，下载完成后自动上传至目标存储源并清理本地缓存。
  - 自动截取视频封面图（`_lumina/thumbs/`）及 MKV 无损转 MP4。
  - 实时上报 CPU、内存、磁盘、网络速率、累计流量、IP（IPv4 优先，无 IPv4 时回退 IPv6）与上传日志。
  - 自动清理已完成 / 已移除的 Aria2 任务记录，保留错误记录便于排查。
- **界面体验**
  - 采用 **极简雾霾蓝（Minimal Mist Blue）** 轻毛玻璃风格，内置浅色 / 深色模式切换。
  - 使用 URL Hash 路由，浏览器刷新可停留在当前视图。

---

## 界面预览

### 登录页

| 浅色模式 | 深色模式 |
| :---: | :---: |
| <img src="docs/login-light.jpg" alt="登录页浅色模式" width="100%" /> | <img src="docs/login-dark.jpg" alt="登录页深色模式" width="100%" /> |

### 后台管理页

| 浅色模式 | 深色模式 |
| :---: | :---: |
| <img src="docs/dashboard-light.jpg" alt="后台管理页浅色模式" width="100%" /> | <img src="docs/dashboard-dark.jpg" alt="后台管理页深色模式" width="100%" /> |

---

## 架构概览

```mermaid
flowchart LR
  Browser["浏览器 / 客户端"]
  Worker["Cloudflare Workers (API / 静态资源)"]
  D1[("Cloudflare D1")]
  S3[("S3 / R2 对象存储")]
  VPS["VPS 下载节点 (Aria2 + Rclone + FFmpeg)"]

  Browser -- "管理 / 鉴权 / 预签名请求" --> Worker
  Worker <--> D1
  Browser -. "预签名 URL 直传 / 直下" .-> S3
  VPS -- "心跳上报 / 拉取任务" --> Worker
  VPS -- "下载完成后直传 / 清理本地" --> S3
```

---

## 快速部署

### 方式一：一键部署到 Cloudflare（推荐）

仓库内置已脱敏的 `wrangler.toml`（不含 `database_id` 与自定义域名）及自动建表逻辑：

1. 点击本页顶部的 **Deploy to Cloudflare** 按钮，授权关联你的 GitHub 账号。
2. Cloudflare 会自动克隆仓库、创建名为 `lumina-drive-db` 的 D1 数据库并绑定为 `DB`。
3. 部署完成后首次访问时，Worker 会自动初始化 D1 表结构与索引，**无需手动执行 SQL**。
4. 进入 **Workers & Pages → lumina-drive → Settings → Variables and Secrets**，添加以下 **Secret**：
   - `AUTH_PASSWORD`：控制台登录密码
   - `SESSION_SECRET`：随机长字符串（建议 ≥ 32 字节十六进制），用于会话签名与存储凭据加密
5. （可选）在 **Settings → Domains & Routes** 中绑定自定义域名。

### 方式二：Wrangler CLI 部署

前置条件：Node.js 18+ 与 Cloudflare 账号。

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/obace/lumina-drive.git
cd lumina-drive
npm install

# 2. 登录 Cloudflare
npx wrangler login

# 3. 设置安全密钥
npx wrangler secret put AUTH_PASSWORD
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET

# 4. 部署（首次 deploy 会自动创建 D1；首次访问自动建表）
npx wrangler deploy
```

> 如需手动初始化数据库，可执行：
> ```bash
> npx wrangler d1 execute lumina-drive-db --remote --file=./migrations/0001_init.sql
> ```

---

## 环境变量与密钥

| 名称 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `DB` | D1 Binding | 是 | — | D1 数据库绑定（默认名称 `lumina-drive-db`） |
| `ASSETS` | Assets Binding | 是 | — | 静态资源目录绑定（`./public`） |
| `SITE_TITLE` | Variable | 否 | `Lumina Drive` | 站点显示标题 |
| `AUTH_PASSWORD` | Secret | 强烈建议 | 空（免密） | 后台登录密码；未配置时允许直接访问 |
| `SESSION_SECRET` | Secret | 强烈建议 | 回退至 `AUTH_PASSWORD` | 会话 HMAC 签名与存储凭据 AES-GCM 加密密钥 |

> **提示**：修改 `SESSION_SECRET` 后，此前写入数据库的已加密存储源密钥将无法解密，请妥善保存或仅在重新配置存储源时更换。

---

## 存储源配置

登录后台后，进入 **设置 → 添加存储源**：

1. **手动接入任意 S3**：填写 `Endpoint`、`Bucket`、`Region`、`Access Key ID`、`Secret Access Key` 以及寻址方式（`virtual-host` 或 `path`）。
2. **Cloudflare R2 Token 一键接入**：填写具备 R2 读写权限的 API Token 与 Account ID，自动完成创建/关联与 CORS 设置。

### CORS 参考配置

由于浏览器直连对象存储执行上传与预览，手动接入时请确保存储桶已配置 CORS 规则（按需将 `*` 替换为你的实际域名）：

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "PUT", "HEAD", "DELETE"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 3600
  }
]
```

---

## VPS 离线下载端接入

1. 登录后台 → **离线下载** → 添加节点并复制一键安装命令。
2. 在 Debian / Ubuntu Linux VPS 上以 `root` 执行命令。脚本会自动安装并启动 `aria2`、`rclone`、`ffmpeg` 及探针代理 `lumina-agent`。
3. 代理会定时上报节点状态、同步后台配置的 S3 存储源到 Rclone，并在任务完成后自动上传与清理本地临时文件。

### 常用运维命令

```bash
# 查看服务状态
systemctl status lumina-aria2 lumina-agent

# 实时查看代理日志
journalctl -u lumina-agent -f

# 重启下载与代理服务
systemctl restart lumina-aria2 lumina-agent
```

> **网络说明**：探针优先展示 IPv4，无 IPv4 时回退展示 IPv6。下载端需要出站访问 Tracker/Peers、目标 S3 存储及 Worker 域名。

---

## ONLYOFFICE 在线编辑（可选）

如需完整版 Word / Excel / PPT 在线编辑并自动保存回 S3，可在独立的 VPS 上（建议 **≥ 2 vCPU / 4 GB RAM**，勿与低内存下载节点混装）运行仓库附带的 [docs/onlyoffice/docker-compose.yml](docs/onlyoffice/docker-compose.yml)：

```bash
# 1. 下载编排文件并替换 JWT_SECRET
mkdir -p onlyoffice && cd onlyoffice
curl -fsSL https://raw.githubusercontent.com/obace/lumina-drive/main/docs/onlyoffice/docker-compose.yml -o docker-compose.yml
sed -i "s/CHANGE_ME_TO_A_STRONG_SECRET/$(openssl rand -hex 24)/" docker-compose.yml

# 2. 启动容器并通过 Caddy / Nginx / Cloudflare Tunnel 暴露 HTTPS 域名（如 https://docs.example.com）
docker compose up -d
```

启动完成后，进入云盘后台 **设置 → ONLYOFFICE 在线编辑**，填入你的 HTTPS 地址与相同 `JWT_SECRET`，点击「保存配置」并「测试连通性」。保存文档时 Worker 会校验回调令牌与 JWT，自动将最新版本写回对应 S3 存储源。

---

## 路由概览

| 路径 | 权限 | 说明 |
| :--- | :--- | :--- |
| `/` | 公开（数据需登录） | 云盘前端控制台（Hash 路由） |
| `/s/:code` | 公开（可选提取码） | 独立文件分享预览与下载页 |
| `/i/:code` | 公开 | 永久图床短链（302 跳转至内联预签名 URL） |
| `/api/health` | 公开 | 健康检查与运行信息 |
| `/api/auth/*` | 公开 | 登录、登出与会话状态校验 |
| `/api/*` | 需登录 | 文件、存储源、分享、图床与下载节点管理接口 |

---

## 目录结构

```text
.
├── docs/
│   ├── onlyoffice/docker-compose.yml # ONLYOFFICE 独立部署模板
│   ├── login-light.jpg      # 登录页预览（浅色）
│   ├── login-dark.jpg       # 登录页预览（深色）
│   ├── dashboard-light.jpg  # 后台页面预览（浅色）
│   └── dashboard-dark.jpg   # 后台页面预览（深色）
├── migrations/
│   └── 0001_init.sql        # D1 初始化迁移脚本
├── public/
│   ├── index.html           # 主应用入口
│   ├── share.html           # 独立分享页
│   ├── app.js               # 前端业务与交互逻辑
│   ├── preview.js           # 增强预览模块（Markdown / 代码 / 表格 / Office / ZIP）
│   ├── styles.css           # 基础布局与组件样式
│   ├── styles-minimal.css   # 极简雾霾蓝主题变量与覆写（浅/深色）
│   ├── styles-preview.css   # 增强预览组件样式
│   ├── bg-minimal-*.jpg     # 浅色 / 深色极简背景图
│   └── favicon.* / apple-touch-icon.png
├── src/
│   ├── worker.js            # Workers 路由、鉴权、自动建表与业务 API
│   ├── s3.js                # S3 签名、列举、读写、删除与 CORS 封装
│   ├── crypto.js            # Web Crypto 哈希、HMAC 会话与 AES-GCM 加密
│   └── downloader.js        # 节点一键部署脚本生成与辅助工具
├── schema.sql               # D1 表结构定义
├── wrangler.toml            # Cloudflare Workers 部署配置
└── package.json
```

---

## 开发与调试

```bash
# 本地启动预览
npm run dev

# 校验脚本语法
node --check public/app.js
node --check src/worker.js

# 发布到生产环境
npm run deploy
```

### 极简雾霾蓝主题色值

主题样式定义在 [public/styles-minimal.css](public/styles-minimal.css)，如需二次定制可调整以下 CSS 变量：

| 变量 | 浅色模式 | 深色模式 | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg` | `#f2f4f7` | `#151920` | 页面画布底色 |
| `--bg-elevated` | `rgba(255,255,255,0.80)` | `rgba(25,30,38,0.78)` | 毛玻璃卡片底色 |
| `--text` | `#1f2937` | `#e8edf4` | 主文字颜色 |
| `--accent` | `#3b6ea5` | `#6ea8e5` | 雾霾蓝主色 |
| `--accent-3` | `#7da6d2` | `#9cc4ee` | 雾霾蓝渐近过渡色 |

---

## 安全说明

- 部署完成后请**第一时间设置 `AUTH_PASSWORD` 和 `SESSION_SECRET`**。
- 若 Fork 本仓库绑定生产环境，请勿提交个人 `database_id`、自定义域名、API Token、S3 密钥、`.dev.vars` 或 `.wrangler/` 目录。

---

## 许可证

本项目采用 [ISC License](https://opensource.org/licenses/ISC) 开源许可。
