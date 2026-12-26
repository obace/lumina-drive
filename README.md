<div align="center">

<img src="public/favicon.svg" width="64" height="64" alt="Lumina Drive Logo" />

# Lumina Drive

**基于 Cloudflare Workers + D1 的轻量多 S3 私人云盘**

聚合对象存储 · 预签名直链分发 · 永久图床 · 增强预览与在线编辑 · VPS 离线下载与云端解压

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
- [环境变量与密钥](#环境变量与密钥)
- [存储源配置](#存储源配置)
- [VPS 离线下载与云端解压](#vps-离线下载与云端解压)
- [ONLYOFFICE 在线编辑（可选）](#onlyoffice-在线编辑可选)
- [路由与接口概览](#路由与接口概览)
- [目录结构](#目录结构)
- [开发与主题定制](#开发与主题定制)
- [安全说明](#安全说明)
- [许可证](#许可证)

---

## 功能特性

### 存储与文件管理
- **多 S3 聚合**：兼容任意 S3 协议对象存储（Cloudflare R2、Railway Bucket、Oracle Cloud、Backblaze B2、MinIO 等），支持添加、重命名、测试连通性、设置默认源与切换。
- **Cloudflare R2 Token 一键接入**：填写 Account 级 R2 Token 即可自动创建/绑定存储桶（支持选择区域提示 `locationHint`）并配置 CORS。
- **零中转直链传输**：上传、下载、预览与文本编辑保存均通过 S3 预签名 URL 在客户端与对象存储之间直连，不占用 Worker 带宽。
- **完整操作能力**：文件夹管理、拖拽上传、重命名、移动、批量删除、星标收藏、实时搜索、排序与 URL Hash 路由（刷新保持当前页面）。

### 预览、编辑与解压
- **媒体与文档预览**：支持图片（灯箱放大）、视频（含封面图）、音频、PDF。
- **富文本与代码预览**：Markdown GFM 渲染（`marked` + `DOMPurify` + 代码高亮）、常见语言语法高亮（`highlight.js`）、JSON 格式化切换、CSV/TSV 表格筛选浏览（按需懒加载，零平时开销）。
- **在线文本编辑**：`.md` / `.txt` / `.json` / `.csv` / 常见代码文件（≤ 2 MB）支持在浏览器内编辑（`Tab` 两空格缩进、`Ctrl/Cmd + S` 保存、未保存提示），通过预签名 PUT 直写回 S3。
- **Office 在线阅读与编辑**：
  - `.docx` / `.xlsx` / `.xls` 默认 **「隐私本地」** 解析（`mammoth.js` / `SheetJS`，数据不经第三方，表格支持多工作表与筛选）。
  - 一键切换 **「微软高清」**（Microsoft Office Online Viewer，`.doc` / `.ppt` / `.pptx` 需确认后调用）。
  - 对接自建 **ONLYOFFICE Document Server** 后自动解锁完整版 Word / Excel / PPT **「在线编辑」** 并回调写回 S3。
- **压缩包浏览与云端解压**：
  - `.zip` 基于 HTTP Range 请求仅读取目录（不下载整包），支持搜索、单文件预览（图片/文本/Markdown/代码/PDF）与按需提取下载；存储桶未开放 Range 跨域时自动提供小文件回退。
  - 大压缩包或 `.rar` / `.7z` / `.tar` / `.gz` / `.tgz` / `.bz2` / `.xz`（含加密包）可一键下发给在线 VPS 节点完成**云端解压回传**并自动清理本地缓存。

### 外链分发与离线下载
- **永久图床（`/i/:code`）**：固定短链 302 跳转至内联预签名 URL，一键复制 Markdown / HTML / BBCode 格式。
- **独立分享页（`/s/:code`）**：与主站统一的极简雾霾蓝风格（继承浅/深色），支持提取码、过期时间、大屏预览、外部播放器调用（IINA / PotPlayer / VLC）及直链复制。
- **VPS 离线下载与实时探针**：后台一键生成安装脚本（Aria2 + Rclone + FFmpeg + `p7zip-full` + 探针代理），支持磁力/HTTP 推送、自动同步多 S3 源、下载完成自动上传并清理本地、视频封面截取与 MKV 无损转 MP4、实时 CPU/内存/磁盘/网速/累计流量/IP（IPv4 优先）监控及已完成任务自动清理。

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
  VPS["VPS 节点 (Aria2 + Rclone + FFmpeg + 7z)"]
  OO["ONLYOFFICE 容器 (可选)"]

  Browser -- "管理 / 鉴权 / 签名请求" --> Worker
  Worker <--> D1
  Browser -. "预签名 URL 直传 / 直下 / Range 读取" .-> S3
  VPS -- "心跳上报 / 拉取下载与解压任务" --> Worker
  VPS -- "直传结果 / 清理本地缓存" --> S3
  OO -- "保存回调 (HMAC + JWT)" --> Worker
  OO -. "拉取预签名文档" .-> S3
```

---

## 快速部署

### 方式一：一键部署到 Cloudflare（推荐）

仓库内置已脱敏的 `wrangler.toml`（不含 `database_id` 与自定义域名）及自动建表逻辑：

1. 点击本页顶部的 **Deploy to Cloudflare** 按钮，授权关联 GitHub 账号。
2. Cloudflare 自动克隆仓库、创建 `lumina-drive-db` 数据库并绑定为 `DB`。
3. 首次访问时 Worker 自动初始化所有 D1 表与索引，**无需手动执行 SQL**。
4. 进入 **Workers & Pages → lumina-drive → Settings → Variables and Secrets** 添加密钥：
   - `AUTH_PASSWORD`：控制台登录密码
   - `SESSION_SECRET`：随机长字符串（建议 ≥ 32 字节十六进制），用于会话签名与凭据加密
5. （可选）在 **Settings → Domains & Routes** 绑定自定义域名。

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

# 4. 部署（自动创建 D1；首次访问自动建表）
npx wrangler deploy
```

> 如需手动初始化表结构：
> ```bash
> npx wrangler d1 execute lumina-drive-db --remote --file=./migrations/0001_init.sql
> ```

---

## 环境变量与密钥

| 名称 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :---: | :--- | :--- |
| `DB` | D1 Binding | 是 | — | D1 数据库绑定（默认 `lumina-drive-db`） |
| `ASSETS` | Assets Binding | 是 | — | 静态资源目录绑定（`./public`） |
| `SITE_TITLE` | Variable | 否 | `Lumina Drive` | 站点显示标题 |
| `AUTH_PASSWORD` | Secret | 强烈建议 | 空（免密） | 后台登录密码；未配置时允许直接访问 |
| `SESSION_SECRET` | Secret | 强烈建议 | 回退至 `AUTH_PASSWORD` | 会话 HMAC 签名、回调令牌与凭据 AES-GCM 加密密钥 |
| `ONLYOFFICE_URL` | Variable | 否 | — | 可选默认 ONLYOFFICE 服务地址（也可在后台动态配置） |
| `ONLYOFFICE_JWT_SECRET` | Secret | 否 | — | 可选默认 ONLYOFFICE JWT 密钥（也可在后台加密保存） |

> 更换 `SESSION_SECRET` 会导致 D1 中已加密的存储源 Secret 与 ONLYOFFICE JWT 无法解密，请妥善保存。

---

## 存储源配置

进入后台 **设置 → 添加存储源**：

- **通用 S3 协议**：填写 `Endpoint`、`Bucket`、`Region`、`Access Key ID`、`Secret Access Key` 及寻址方式（`virtual-host` / `path`）。
- **Cloudflare R2 Token 一键接入**：填写具备 R2 读写权限的 API Token 与 Account ID，自动完成配置与 CORS 规则写入。

### CORS 参考配置

直传、在线编辑保存与 `.zip` Range 按需浏览需要存储桶暴露以下响应头（生产环境可将 `*` 替换为你的实际域名）：

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "PUT", "HEAD", "POST", "DELETE"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Content-Length", "Content-Type", "Content-Range", "Accept-Ranges"],
    "MaxAgeSeconds": 86400
  }
]
```

---

## VPS 离线下载与云端解压

1. 登录后台 → **设置 → VPS 下载端一键部署**，生成专属安装命令。
2. 在 Debian / Ubuntu Linux VPS 上以 `root` 执行命令，自动安装 `aria2`、`rclone`、`ffmpeg`、`p7zip-full` 与 `lumina-agent`。
3. 节点启动后自动出现在 **离线下载** 页面，支持：
   - 推送磁力 / HTTP / HTTPS 下载任务，动态选择目标存储源与目录。
   - 对网盘中已有压缩包右键 **「云端解压」**，选择节点、目标盘、目录与可选密码，后台线程执行完毕后自动上传并清理本地临时文件。

### 常用运维命令

```bash
# 查看服务状态
systemctl status lumina-aria2 lumina-agent

# 实时查看代理与上传/解压日志
journalctl -u lumina-agent -f
tail -f /var/log/lumina-upload.log

# 重启服务
systemctl restart lumina-aria2 lumina-agent
```

> **网络说明**：探针优先显示 IPv4，无 IPv4 时自动回退显示 IPv6。升级旧节点时重新执行一次最新一键安装命令即可同步获取 `p7zip-full` 与云端解压支持。

---

## ONLYOFFICE 在线编辑（可选）

如需完整版 Word / Excel / PPT 在线编辑与自动回存 S3，请使用独立的 VPS（建议 **≥ 2 vCPU / 4 GB RAM**，勿与低内存下载节点混装），部署 [docs/onlyoffice/docker-compose.yml](docs/onlyoffice/docker-compose.yml)：

```bash
mkdir -p onlyoffice && cd onlyoffice
curl -fsSL https://raw.githubusercontent.com/obace/lumina-drive/main/docs/onlyoffice/docker-compose.yml -o docker-compose.yml
sed -i "s/CHANGE_ME_TO_A_STRONG_SECRET/$(openssl rand -hex 24)/" docker-compose.yml
docker compose up -d
```

通过 Caddy / Nginx / Cloudflare Tunnel 将 `127.0.0.1:8080` 暴露为 HTTPS 域名（如 `https://docs.example.com`），随后进入后台 **设置 → ONLYOFFICE 在线编辑** 填入地址与相同 `JWT_SECRET`，保存并点击「测试连通性」。

---

## 路由与接口概览

| 路径 | 权限 | 说明 |
| :--- | :--- | :--- |
| `/` | 公开（数据需登录） | 云盘前端控制台（Hash 路由） |
| `/s/:code` | 公开（可选提取码） | 独立文件分享预览与下载页 |
| `/i/:code` | 公开 | 永久图床短链（302 至内联预签名 URL） |
| `/api/health` | 公开 | 健康检查与运行信息 |
| `/api/auth/*` | 公开 | 登录、登出与会话状态 |
| `/api/onlyoffice/callback` | 回调令牌 + JWT | ONLYOFFICE 文档保存回调（写回 S3） |
| `/api/files/*` | 需登录 | 文件列表、预签名上传/下载、文本读取、星标/重命名/移动/删除 |
| `/api/storages/*` | 需登录 | 多 S3 存储源管理与 R2 Token 一键接入 |
| `/api/shares/*`、`/api/images/*` | 需登录 | 分享与图床外链管理 |
| `/api/offline/*` | 需登录 | 节点探针状态、下载任务推送/控制、云端解压下发 |
| `/api/onlyoffice/*` | 需登录 | ONLYOFFICE 配置、连通性测试与编辑器签名配置 |

---

## 目录结构

```text
.
├── docs/
│   ├── onlyoffice/docker-compose.yml  # ONLYOFFICE 独立部署编排模板
│   ├── login-light.jpg                # 登录页预览（浅色）
│   ├── login-dark.jpg                 # 登录页预览（深色）
│   ├── dashboard-light.jpg            # 后台管理页预览（浅色）
│   └── dashboard-dark.jpg             # 后台管理页预览（深色）
├── migrations/
│   └── 0001_init.sql                  # D1 初始化迁移脚本
├── public/
│   ├── index.html                     # 主应用入口
│   ├── share.html                     # 独立分享页（同款雾霾蓝主题）
│   ├── app.js                         # 主前端业务与交互逻辑
│   ├── preview.js                     # 增强预览/编辑/ZIP/ONLYOFFICE 模块
│   ├── styles.css                     # 基础布局样式
│   ├── styles-minimal.css             # 极简雾霾蓝主题（浅/深色）
│   ├── styles-preview.css             # 预览与编辑器样式
│   ├── bg-minimal-*.jpg               # 浅色 / 深色极简背景图
│   └── favicon.* / apple-touch-icon.png
├── src/
│   ├── worker.js                      # Workers 路由、鉴权、自动建表与全部 API
│   ├── s3.js                          # S3 签名、列举、读写、删除与 CORS 封装
│   ├── crypto.js                      # Web Crypto 哈希、HMAC、JWT 与 AES-GCM
│   └── downloader.js                  # 下载端一键脚本与 agent.py（含云端解压）
├── schema.sql                         # D1 表结构定义
├── wrangler.toml                      # Cloudflare Workers 一键部署配置
└── package.json
```

---

## 开发与主题定制

```bash
# 本地预览
npm run dev

# 校验脚本语法
node --check src/worker.js
node --check src/s3.js
node --check src/crypto.js
node --check src/downloader.js
node --check public/app.js
node --check public/preview.js

# 部署发布
npm run deploy
```

### 极简雾霾蓝（Minimal Mist Blue）色值

样式定义在 [public/styles-minimal.css](public/styles-minimal.css)，遵循 70 / 20 / 10 比例（冷灰白画布 / 轻毛玻璃卡片 / 雾霾蓝克制点缀）：

| 变量 | 浅色模式 | 深色模式 | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg` | `#f2f4f7` | `#151920` | 画布底色 |
| `--bg-elevated` | `rgba(255,255,255,0.80)` | `rgba(25,30,38,0.78)` | 玻璃卡片底色 |
| `--text` | `#1f2937` | `#e8edf4` | 主文字颜色 |
| `--accent` | `#3b6ea5` | `#6ea8e5` | 雾霾蓝主色 |
| `--accent-3` | `#7da6d2` | `#9cc4ee` | 雾霾蓝过渡色 |

---

## 安全说明

- 部署完成后请立即设置 `AUTH_PASSWORD` 与 `SESSION_SECRET`（至少 32 字节随机值）。
- 若 Fork 本仓库绑定生产环境，请勿提交个人 `database_id`、自定义域名、API Token、S3 密钥、`.dev.vars` 或 `.wrangler/` 目录。

---

## 许可证

本项目采用 [ISC License](https://opensource.org/licenses/ISC) 开源许可。
