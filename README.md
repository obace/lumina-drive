# Lumina Drive (Cloudflare Workers Edition)

运行在 **Cloudflare Workers + D1** 上的轻量私人多存储云盘，支持聚合多个 S3 兼容对象存储、预签名直链分发、永久图床外链、文件分享与 VPS 离线下载探针。

采用 **极简雾霾蓝（Minimal Mist Blue）** 轻毛玻璃界面，支持浅色 / 深色模式与 URL Hash 路由（刷新保持当前页面）。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/obace/lumina-drive)

> **一键部署说明**：仓库内置无硬编码 `database_id` / 域名的 `wrangler.toml` 与自动建表逻辑（首次请求自动初始化 D1 表结构）。点击上方按钮即可自动创建 D1 并部署到你的 Cloudflare 账号；部署完成后，请务必前往 Worker 的 **Settings → Variables and Secrets** 添加密钥：
> - `AUTH_PASSWORD`（控制台登录密码，强烈建议设置）
> - `SESSION_SECRET`（随机长字符串，用于会话签名与存储凭据加密）

## 核心特性

- **多 S3 存储聚合**：自由挂载任意 S3 兼容存储（Cloudflare R2、Railway Bucket、Oracle Cloud、Backblaze B2、MinIO 等），支持添加、重命名、测试连通性、设置默认与快速切换。
- **Cloudflare R2 Token 一键接入**：填写 Account 级 R2 Token 即可自动发现或创建存储桶（支持自选区域提示 `locationHint`）、配置 CORS 并写入加密凭据。
- **零中转直传直下**：所有文件上传与下载均通过 S3 预签名 URL 在客户端与存储桶之间直连，不占用 Worker 带宽。
- **文件管理与在线预览**：支持新建文件夹、上传/拖拽上传、重命名、移动、批量删除、收藏夹、搜索排序，以及图片、视频、音频、PDF 与文本/代码在线预览。
- **永久图床外链 (`/i/:code`)**：生成固定短链并 302 跳转至内联预签名地址，面板一键复制 Markdown / HTML / BBCode 格式。
- **独立分享页 (`/s/:code`)**：支持设置提取码与有效期，大屏预览图片/视频/音频/PDF，提供外部播放器直链调用（IINA / PotPlayer / VLC）与直链复制。
- **VPS 离线下载与实时探针**：在面板生成一键部署脚本，将任意 Linux VPS 接入为下载节点（Aria2 + Rclone + FFmpeg）：
  - 支持磁力 / HTTP / HTTPS 任务推送，下载完成后自动上传至指定 S3 存储源并清理 VPS 本地缓存。
  - 自动截取视频封面图（`_lumina/thumbs/`）与 MKV 无损转 MP4。
  - 实时上报 CPU、内存、磁盘、网络速率、累计流量、IP（IPv4 优先，无 IPv4 时回退 IPv6）与上传日志。
  - 自动清理已完成 / 已移除的 Aria2 任务记录（保留错误记录便于排查）。

## 目录结构

```text
.
├── src/
│   ├── worker.js          # Workers 路由、鉴权、文件/分享/图床/存储 API
│   ├── s3.js              # S3 签名、列举、读写与删除封装（aws4fetch）
│   ├── crypto.js          # 密码哈希、会话签名与存储凭据加密
│   └── downloader.js      # 下载节点一键安装脚本与心跳/指令接口
├── public/
│   ├── index.html         # 主应用入口
│   ├── share.html         # 独立分享页
│   ├── app.js             # 前端交互逻辑
│   ├── styles.css         # 基础布局样式
│   ├── styles-minimal.css # 极简雾霾蓝主题（浅色/深色）
│   ├── bg-minimal-*.jpg   # 浅色/深色极简背景图
│   └── favicon.* / apple-touch-icon.png
├── migrations/
│   └── 0001_init.sql      # D1 迁移脚本（与 schema.sql 一致）
├── schema.sql             # D1 数据库表结构
├── wrangler.toml          # 一键部署配置（无个人 ID 与域名）
└── package.json
```

## 快速部署

### 方式一：一键部署到 Cloudflare（推荐）

点击本页顶部的 **Deploy to Cloudflare** 按钮，授权连接 GitHub 并完成部署：
1. Cloudflare 会自动克隆仓库、创建名为 `lumina-drive-db` 的 D1 数据库并绑定 `DB`。
2. 首次访问 Worker 时会自动执行建表语句，无需手动导入 SQL。
3. 部署成功后，打开 **Workers & Pages → lumina-drive → Settings → Variables and Secrets**，添加以下 **Secret**：
   - `AUTH_PASSWORD`：你的控制台登录密码
   - `SESSION_SECRET`：随机 32 字节以上的密钥（用于加密存储凭据与签名会话）
4. （可选）在 **Settings → Domains & Routes** 绑定你自己的自定义域名。

### 方式二：使用 Wrangler CLI 部署

```bash
npm install
npx wrangler login

# 可选：手动创建 D1（不执行也会在 deploy 时自动创建并写回 database_id）
npx wrangler d1 create lumina-drive-db

# 配置密钥
npx wrangler secret put AUTH_PASSWORD
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET

# 部署（首次访问自动建表，也可手动执行 migrations/0001_init.sql）
npx wrangler deploy
```

> 若你是从更早版本升级且 `nodes` 表缺少流量字段，可手动执行：
> ```sql
> ALTER TABLE nodes ADD COLUMN net_rx_total INTEGER NOT NULL DEFAULT 0;
> ALTER TABLE nodes ADD COLUMN net_tx_total INTEGER NOT NULL DEFAULT 0;
> ALTER TABLE nodes ADD COLUMN net_rx_speed INTEGER NOT NULL DEFAULT 0;
> ALTER TABLE nodes ADD COLUMN net_tx_speed INTEGER NOT NULL DEFAULT 0;
> ```

## 添加存储源

1. 登录后台 → 进入 **设置** → **添加存储源**。
2. 支持两种方式：
   - **手动填写 S3 参数**：输入 `Endpoint`、`Bucket`、`Region`、`Access Key ID`、`Secret Access Key` 以及路径风格（`virtual-host` 或 `path`）。
   - **Cloudflare R2 Token 一键接入**：提供具备 R2 读写权限的 API Token 与 Account ID，自动完成配置。
3. **CORS 提示**：由于上传与预览采用浏览器直连存储桶，请确保存储桶已允许你的站点域名跨域访问（至少允许 `GET`、`PUT`、`HEAD`、`DELETE` 及 `ETag` 等响应头）。

## 接入 VPS 离线下载端

1. 登录后台 → 进入 **离线下载** → 添加/复制节点一键安装命令。
2. 在你的 Debian/Ubuntu Linux VPS 上以 root 执行命令，脚本会自动安装并配置 `aria2`、`rclone`、`ffmpeg` 与上报代理 `lumina-agent`。
3. 代理每隔数秒向 Worker 上报探针指标与任务进度，并自动同步后台配置的 S3 存储源到 Rclone。
4. 若需要查看或排查服务状态，可在 VPS 上使用：
   ```bash
   systemctl status lumina-aria2 lumina-agent
   journalctl -u lumina-agent -f
   ```

> **纯 IPv6 VPS 提示**：探针会自动优先显示 IPv4，没有 IPv4 时回退显示 IPv6。下载端依赖出站访问 Tracker/Peers、对象存储与 Workers 域名，建议至少确保目标网络可正常出站连通。

## 主题风格速查（极简雾霾蓝）

本项目界面基于 **极简雾霾蓝（Minimal Mist Blue）** 轻毛玻璃规范，核心色值位于 [public/styles-minimal.css](public/styles-minimal.css)：

| 角色 | 浅色模式 | 深色模式 |
| :--- | :--- | :--- |
| 画布背景 `--bg` | `#f2f4f7` | `#151920` |
| 玻璃卡片 `--bg-elevated` | `rgba(255,255,255,0.80)` | `rgba(25,30,38,0.78)` |
| 雾霾蓝主色 `--accent` | `#3b6ea5` | `#6ea8e5` |
| 过渡浅蓝 `--accent-3` | `#7da6d2` | `#9cc4ee` |

## 常用开发与运维命令

```bash
# 本地开发预览
npx wrangler dev

# 校验前端脚本语法
node --check public/app.js

# 发布更新
npx wrangler deploy
```

## 安全与二开提醒

如果你 Fork 本仓库并绑定了自己的生产环境，请注意不要提交：
- 填入你个人 `database_id` 或真实域名的配置改动（建议在 Cloudflare Dashboard 中管理域名与变量）
- 任何 API Token、S3 密钥、登录密码或 `.d1_id`、`.wrangler/`、`.dev.vars` 文件

## License

ISC
