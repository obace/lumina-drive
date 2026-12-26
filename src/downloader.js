// Upgraded multi-S3 VPS Installer Script (Aria2 + Rclone + FFmpeg + Multi-Storage Probe Agent)

function shSingleQuote(str) {
  return `'${String(str ?? '').replace(/'/g, `'\\''`)}'`;
}

export function normalizeTargetPrefix(raw) {
  const cleaned = String(raw ?? '离线下载')
    .replace(/\\/g, '/')
    .replace(/\0/g, '')
    .trim();
  const parts = cleaned
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..' && !p.startsWith('_lumina'));
  return parts.join('/');
}

export function buildInstallScript({
  serverUrl,
  agentToken,
  nodeName = '',
  defaultStorage = null,
  targetPrefix = '离线下载',
  rpcPort = 6800,
  rpcSecret = '',
  downloadDir = '/opt/lumina-dl/downloads',
}) {
  const safePrefix = normalizeTargetPrefix(targetPrefix);
  const safePort = Math.min(65535, Math.max(1024, Number(rpcPort) || 6800));
  const safeDir = downloadDir.replace(/[^a-zA-Z0-9/_-]/g, '') || '/opt/lumina-dl/downloads';
  const defId = defaultStorage?.id || '';
  const defBucket = defaultStorage?.bucket || '';

  return `#!/usr/bin/env bash
set -euo pipefail

echo "=================================================="
echo "  Lumina Drive Workers · 多存储 VPS 下载端部署"
echo "  模式：Aria2 下载 -> 动态直传任意 S3 (0 流量费)"
echo "=================================================="

if [ "$(id -u)" -ne 0 ]; then
  echo "[错误] 请使用 root 权限运行此脚本（例如 sudo bash）"
  exit 1
fi

SERVER_URL=${shSingleQuote(serverUrl)}
AGENT_TOKEN=${shSingleQuote(agentToken)}
NODE_NAME=${shSingleQuote(nodeName)}
DEFAULT_STORAGE_ID=${shSingleQuote(defId)}
DEFAULT_BUCKET=${shSingleQuote(defBucket)}
TARGET_PREFIX=${shSingleQuote(safePrefix)}
RPC_PORT=${shSingleQuote(String(safePort))}
RPC_SECRET=${shSingleQuote(rpcSecret)}
DOWNLOAD_DIR=${shSingleQuote(safeDir)}
BASE_DIR="/opt/lumina-dl"

echo "[1/7] 安装基础依赖 (aria2 / curl / jq / unzip / p7zip / python3 / ffmpeg)..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y -qq
  apt-get install -y -qq aria2 curl ca-certificates unzip p7zip-full jq util-linux coreutils python3 >/dev/null
  apt-get install -y -qq ffmpeg >/dev/null 2>&1 || echo "      [提示] ffmpeg 安装失败，将跳过视频封面与 MKV 转封装"
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y -q aria2 curl ca-certificates unzip p7zip p7zip-plugins jq util-linux coreutils python3 >/dev/null || (dnf install -y -q epel-release >/dev/null && dnf install -y -q aria2 curl ca-certificates unzip p7zip p7zip-plugins jq util-linux coreutils python3 >/dev/null)
  dnf install -y -q ffmpeg >/dev/null 2>&1 || echo "      [提示] ffmpeg 未安装，将跳过视频封面与 MKV 转封装"
elif command -v yum >/dev/null 2>&1; then
  yum install -y -q epel-release >/dev/null 2>&1 || true
  yum install -y -q aria2 curl ca-certificates unzip p7zip p7zip-plugins jq util-linux coreutils python3 >/dev/null
  yum install -y -q ffmpeg >/dev/null 2>&1 || echo "      [提示] ffmpeg 未安装，将跳过视频封面与 MKV 转封装"
else
  echo "[错误] 暂不支持当前包管理器，请手动安装 aria2 和 rclone"
  exit 1
fi

echo "[2/7] 检查并安装 rclone..."
if ! command -v rclone >/dev/null 2>&1; then
  curl -fsSL https://rclone.org/install.sh | bash >/dev/null
fi
echo "      rclone 版本: $(rclone version | head -n 1)"

mkdir -p /root/.config/rclone "$BASE_DIR" "$DOWNLOAD_DIR" "$BASE_DIR/dht"
chmod 700 /root/.config/rclone

echo "[3/7] 写入节点配置..."
NODE_ID_FILE="$BASE_DIR/node_id"
if [ ! -s "$NODE_ID_FILE" ]; then
  cat /proc/sys/kernel/random/uuid > "$NODE_ID_FILE" 2>/dev/null || python3 -c "import uuid; print(uuid.uuid4())" > "$NODE_ID_FILE"
fi
NODE_ID="$(tr -d '[:space:]' < "$NODE_ID_FILE")"
FINAL_NAME="\${NODE_NAME:-$(hostname)}"

python3 - "$BASE_DIR/agent.json" "$SERVER_URL" "$AGENT_TOKEN" "$NODE_ID" "$FINAL_NAME" "$RPC_PORT" "$RPC_SECRET" "$DOWNLOAD_DIR" "$TARGET_PREFIX" "$DEFAULT_STORAGE_ID" "$DEFAULT_BUCKET" <<'CFG_EOF'
import json, sys
cfg = {
    "serverUrl": sys.argv[2].rstrip("/"),
    "agentToken": sys.argv[3],
    "nodeId": sys.argv[4],
    "nodeName": sys.argv[5],
    "rpcPort": int(sys.argv[6]),
    "rpcSecret": sys.argv[7],
    "downloadDir": sys.argv[8],
    "targetPrefix": sys.argv[9],
    "defaultStorageId": sys.argv[10],
    "defaultBucket": sys.argv[11],
}
with open(sys.argv[1], "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=2, ensure_ascii=False)
CFG_EOF
chmod 600 "$BASE_DIR/agent.json"
[ -f "$BASE_DIR/task_targets.json" ] || echo '{}' > "$BASE_DIR/task_targets.json"

echo "[4/7] 写入多存储自动上传脚本（含视频封面 + MKV 无损转 MP4）..."
cat > "$BASE_DIR/upload.sh" <<'HOOK_EOF'
#!/usr/bin/env bash
set -uo pipefail

GID="\${1:-}"
NUM_FILES="\${2:-0}"
FILE_PATH="\${3:-}"
LOG_FILE="/var/log/lumina-upload.log"
LOCK_FILE="/tmp/lumina-upload.lock"
THUMB_TMP_DIR="/tmp/lumina-thumbs"
AGENT_CFG="/opt/lumina-dl/agent.json"
TARGETS_FILE="/opt/lumina-dl/task_targets.json"
RCLONE_CONF="/root/.config/rclone/rclone.conf"

mkdir -p "$THUMB_TMP_DIR"
ts() { date '+%Y-%m-%d %H:%M:%S'; }
log() { echo "[$(ts)] $*" >> "$LOG_FILE"; }

if [ "$NUM_FILES" = "0" ] || [ -z "$FILE_PATH" ]; then
  exit 0
fi

case "$FILE_PATH" in
  *.torrent) exit 0 ;;
esac

# 从 agent.json 和 task_targets.json 解析此任务的目标存储源（支持多 S3 动态投递！）
read -r DOWNLOAD_DIR REMOTE_NAME BUCKET TARGET_PREFIX < <(python3 - "$AGENT_CFG" "$TARGETS_FILE" "$GID" "$FILE_PATH" <<'PYEOF'
import json, os, sys
cfg = json.load(open(sys.argv[1], encoding="utf-8"))
dl_dir = cfg["downloadDir"]
targets = {}
try:
    targets = json.load(open(sys.argv[2], encoding="utf-8"))
except Exception:
    pass
gid = sys.argv[3]
fpath = sys.argv[4]
t = targets.get("gid:" + gid)
if not t:
    # Check by top-level basename / infohash fallback
    rel = fpath.replace(dl_dir + "/", "", 1)
    top = rel.split("/", 1)[0]
    t = targets.get("name:" + top)
sid = (t or {}).get("storageId") or cfg.get("defaultStorageId") or ""
bucket = (t or {}).get("bucket") or cfg.get("defaultBucket") or ""
prefix = (t or {}).get("prefix")
if prefix is None:
    prefix = cfg.get("targetPrefix", "")
prefix = str(prefix).strip("/")
remote = "lumina_" + sid if sid else "lumina"
print(dl_dir, remote, bucket, prefix if prefix else "__ROOT__")
PYEOF
)
[ "$TARGET_PREFIX" = "__ROOT__" ] && TARGET_PREFIX=""

if [ -z "$BUCKET" ]; then
  log "未找到目标 Bucket 配置，跳过上传: $FILE_PATH"
  exit 0
fi

RCLONE_DEST="\${REMOTE_NAME}:\${BUCKET}"
[ -n "$TARGET_PREFIX" ] && RCLONE_DEST="\${REMOTE_NAME}:\${BUCKET}/\${TARGET_PREFIX}"

REL="\${FILE_PATH#\${DOWNLOAD_DIR}/}"
TOP="\${REL%%/*}"
TARGET="\${DOWNLOAD_DIR}/\${TOP}"
[ -e "$TARGET" ] || exit 0

process_video() {
  local vid="$1"
  local rel_under_dl="$2"
  command -v ffmpeg >/dev/null 2>&1 || return 0

  local lower="\${vid,,}"
  case "$lower" in
    *.mkv)
      local mp4_path="\${vid%.*}.mp4"
      local mp4_rel="\${rel_under_dl%.*}.mp4"
      log "尝试无损转封装 MKV -> MP4: $vid"
      if ffmpeg -nostdin -y -loglevel error -i "$vid" -map 0 -c copy -movflags +faststart "$mp4_path" >> "$LOG_FILE" 2>&1; then
        rm -f "$vid"
        vid="$mp4_path"
        rel_under_dl="$mp4_rel"
        log "MKV 无损转封装成功: $vid"
      else
        rm -f "$mp4_path"
        log "MKV 编码不兼容 MP4 容器，保留原文件: $vid"
      fi
      ;;
  esac

  local s3_key
  if [ -n "$TARGET_PREFIX" ]; then
    s3_key="\${TARGET_PREFIX}/\${rel_under_dl}"
  else
    s3_key="\${rel_under_dl}"
  fi
  local hash
  hash="$(printf '%s' "$s3_key" | sha256sum | awk '{print $1}')"
  local thumb_file="\${THUMB_TMP_DIR}/\${hash}.jpg"

  local seek="3"
  if command -v ffprobe >/dev/null 2>&1; then
    local dur
    dur="$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$vid" 2>/dev/null | cut -d'.' -f1 || true)"
    if [ -n "$dur" ] && [ "$dur" -gt 0 ] 2>/dev/null; then
      if [ "$dur" -lt 6 ]; then seek="0"
      elif [ "$dur" -lt 66 ]; then seek="$((dur * 15 / 100))"
      else seek="10"
      fi
    fi
  fi

  if ffmpeg -nostdin -y -loglevel error -ss "$seek" -i "$vid" -frames:v 1 -vf "scale='min(640,iw)':-2" -q:v 4 "$thumb_file" >> "$LOG_FILE" 2>&1 || \
     ffmpeg -nostdin -y -loglevel error -ss 0 -i "$vid" -frames:v 1 -vf "scale='min(640,iw)':-2" -q:v 4 "$thumb_file" >> "$LOG_FILE" 2>&1; then
    if [ -s "$thumb_file" ]; then
      rclone copyto "$thumb_file" "\${REMOTE_NAME}:\${BUCKET}/_lumina/thumbs/\${hash}.jpg" --config "$RCLONE_CONF" --retries 3 >> "$LOG_FILE" 2>&1 && log "封面已上传: $s3_key" || log "封面上传失败: $s3_key"
    fi
  fi
  rm -f "$thumb_file"
}

is_video_file() {
  local f="\${1,,}"
  case "$f" in
    *.mp4|*.mkv|*.webm|*.mov|*.m4v|*.avi|*.flv|*.ogv) return 0 ;;
    *) return 1 ;;
  esac
}

(
  flock -x 200
  log "开始处理任务: $TARGET -> $RCLONE_DEST"
  if [ -d "$TARGET" ]; then
    while IFS= read -r -d '' f; do
      is_video_file "$f" && process_video "$f" "\${f#\${DOWNLOAD_DIR}/}"
    done < <(find "$TARGET" -type f -print0)
    rclone move "$TARGET" "\${RCLONE_DEST}/\${TOP}" --config "$RCLONE_CONF" --exclude '*.aria2' --exclude '*.torrent' --transfers 4 --retries 5 --low-level-retries 10 --delete-empty-src-dirs >> "$LOG_FILE" 2>&1
    RC=$?
  else
    if is_video_file "$TARGET"; then
      process_video "$TARGET" "$TOP"
      if [ ! -e "$TARGET" ] && [ -e "\${TARGET%.*}.mp4" ]; then
        TARGET="\${TARGET%.*}.mp4"
        TOP="\${TOP%.*}.mp4"
      fi
    fi
    rclone move "$TARGET" "$RCLONE_DEST" --config "$RCLONE_CONF" --transfers 4 --retries 5 --low-level-retries 10 >> "$LOG_FILE" 2>&1
    RC=$?
  fi
  if [ "$RC" -eq 0 ]; then
    log "上传成功并已清理本地: $TOP -> $RCLONE_DEST"
    find "$DOWNLOAD_DIR" -name '*.aria2' -mmin +30 -delete 2>/dev/null || true
    find "$DOWNLOAD_DIR" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  else
    log "上传失败 (exit=$RC): $TOP"
  fi
) 200>"$LOCK_FILE" &

exit 0
HOOK_EOF
chmod +x "$BASE_DIR/upload.sh"
touch /var/log/lumina-upload.log

echo "[5/7] 配置并启动 Aria2 服务（qBittorrent 伪装 + DHT + 聚合 Tracker）..."
TRACKERS="$({
  curl -fsSL --max-time 8 https://cf.trackerslist.com/all.txt 2>/dev/null || true
  echo ""
  curl -fsSL --max-time 8 https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_all.txt 2>/dev/null || true
  echo ""
  curl -fsSL --max-time 8 https://cf.trackerslist.com/best.txt 2>/dev/null || true
} | tr -d '\\r' | awk 'NF && $0 !~ /^#/' | sort -u | head -n 220 | paste -sd, - || true)"
TRACKER_COUNT="$(printf '%s' "$TRACKERS" | awk -F',' '{print NF}')"
echo "      已加载精选 Tracker 数量: \${TRACKER_COUNT}"
touch "$BASE_DIR/aria2.session"

cat > "$BASE_DIR/aria2.conf" <<EOF
dir=\${DOWNLOAD_DIR}
input-file=\${BASE_DIR}/aria2.session
save-session=\${BASE_DIR}/aria2.session
save-session-interval=30
log=/var/log/lumina-aria2.log
log-level=notice

continue=true
max-concurrent-downloads=5
max-connection-per-server=16
split=16
min-split-size=4M
file-allocation=falloc
disk-cache=32M
async-dns=true

peer-id-prefix=-qB4650-
peer-agent=qBittorrent/4.6.5
listen-port=51413
dht-listen-port=6881
dht-file-path=\${BASE_DIR}/dht/dht.dat
dht-entry-point=router.bittorrent.com:6881
enable-dht=true
enable-dht6=false
enable-peer-exchange=true
bt-enable-lpd=true
bt-max-peers=200
bt-request-peer-speed-limit=100M
bt-tracker-connect-timeout=15
bt-tracker-timeout=15
bt-tracker-interval=30
bt-min-crypto-level=plain
bt-require-crypto=false
bt-force-encryption=false
bt-save-metadata=true
bt-load-saved-metadata=true
bt-remove-unselected-file=true
bt-detach-seed-only=true
seed-time=0
follow-torrent=true
bt-tracker=\${TRACKERS}

enable-rpc=true
rpc-listen-all=true
rpc-allow-origin-all=true
rpc-listen-port=\${RPC_PORT}
rpc-secret=\${RPC_SECRET}

on-download-complete=\${BASE_DIR}/upload.sh
EOF
chmod 600 "$BASE_DIR/aria2.conf"

cat > "$BASE_DIR/update-trackers.sh" <<'TRK_EOF'
#!/usr/bin/env bash
set -uo pipefail
CONF="/opt/lumina-dl/aria2.conf"
[ -f "$CONF" ] || exit 0
NEW_TRK="$({
  curl -fsSL --max-time 10 https://cf.trackerslist.com/all.txt 2>/dev/null || true
  echo ""
  curl -fsSL --max-time 10 https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_all.txt 2>/dev/null || true
} | tr -d '\\r' | awk 'NF && $0 !~ /^#/' | sort -u | head -n 220 | paste -sd, - || true)"
if [ -n "$NEW_TRK" ]; then
  sed -i "s|^bt-tracker=.*|bt-tracker=\${NEW_TRK}|" "$CONF"
  systemctl restart lumina-aria2 >/dev/null 2>&1 || true
fi
TRK_EOF
chmod +x "$BASE_DIR/update-trackers.sh"
(crontab -l 2>/dev/null | grep -v 'lumina-dl/update-trackers.sh'; echo "0 4 * * * /opt/lumina-dl/update-trackers.sh >/dev/null 2>&1") | crontab - 2>/dev/null || true

{
  echo '#!/usr/bin/env bash'
  printf 'RPC_PORT=%q\\n' "$RPC_PORT"
  printf 'RPC_SECRET=%q\\n' "$RPC_SECRET"
  cat <<'ADD_EOF'
if [ -z "\${1:-}" ]; then
  echo '用法: lumina-add "magnet:?xt=... 或 https://..."'
  exit 1
fi
URI_JSON="$(jq -Rn --arg u "$1" --arg t "token:\${RPC_SECRET}" '{"jsonrpc":"2.0","id":"lumina","method":"aria2.addUri","params":[$t,[$u]]}')"
curl -fsS -H "Content-Type: application/json" -d "$URI_JSON" "http://127.0.0.1:\${RPC_PORT}/jsonrpc"
echo ""
ADD_EOF
} > /usr/local/bin/lumina-add
chmod +x /usr/local/bin/lumina-add

cat > /usr/local/bin/lumina-status <<EOF
#!/usr/bin/env bash
echo "=== 服务状态 ==="
echo "aria2: \$(systemctl is-active lumina-aria2 || true)"
echo "agent: \$(systemctl is-active lumina-agent || true)"
echo "=== 已同步 S3 存储源 ==="
grep '^\\[lumina' /root/.config/rclone/rclone.conf 2>/dev/null || echo "(等待首次同步)"
echo "=== 最近上传日志 ==="
tail -n 20 /var/log/lumina-upload.log 2>/dev/null || echo "(暂无上传记录)"
EOF
chmod +x /usr/local/bin/lumina-status

cat > /etc/systemd/system/lumina-aria2.service <<EOF
[Unit]
Description=Lumina Drive Aria2 Auto-Uploader
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/aria2c --conf-path=\${BASE_DIR}/aria2.conf
Restart=on-failure
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable lumina-aria2 >/dev/null 2>&1
systemctl restart lumina-aria2

echo "[6/7] 安装并启动多存储探针与任务拉取 Agent..."
cat > "$BASE_DIR/agent.py" <<'AGENT_EOF'
#!/usr/bin/env python3
import hashlib
import json
import os
import platform
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request

CFG_PATH = "/opt/lumina-dl/agent.json"
TARGETS_PATH = "/opt/lumina-dl/task_targets.json"
RCLONE_CONF = "/root/.config/rclone/rclone.conf"
INTERVAL_SEC = 4
last_storage_hash = ""

def load_json(path, fallback):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return fallback

def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, path)

def sync_rclone_conf(storages):
    global last_storage_hash
    raw = json.dumps(storages, sort_keys=True)
    h = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    if h == last_storage_hash:
        return
    # Preserve non-lumina sections
    keep_lines = []
    if os.path.exists(RCLONE_CONF):
        skip = False
        with open(RCLONE_CONF, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                s = line.strip()
                if s.startswith("[") and s.endswith("]"):
                    sec = s[1:-1]
                    skip = sec == "lumina" or sec.startswith("lumina_")
                if not skip:
                    keep_lines.append(line)
    blocks = []
    for st in storages:
        sid = st["id"]
        provider = st.get("provider", "s3")
        rclone_provider = "Cloudflare" if provider == "r2" else "Other"
        block = [
            f"[lumina_{sid}]",
            "type = s3",
            f"provider = {rclone_provider}",
            f"access_key_id = {st['accessKeyId']}",
            f"secret_access_key = {st['secretAccessKey']}",
            f"region = {st.get('region') or 'auto'}",
            f"endpoint = {st['endpoint']}",
            "no_check_bucket = true",
        ]
        if st.get("urlStyle") == "path":
            block.append("force_path_style = true")
        blocks.append("\\n".join(block))
    os.makedirs(os.path.dirname(RCLONE_CONF), exist_ok=True)
    content = "".join(keep_lines).rstrip() + "\\n\\n" + "\\n\\n".join(blocks) + "\\n"
    with open(RCLONE_CONF, "w", encoding="utf-8") as f:
        f.write(content)
    os.chmod(RCLONE_CONF, 0o600)
    last_storage_hash = h

def rpc_call(cfg, method, params=None):
    url = f"http://127.0.0.1:{cfg['rpcPort']}/jsonrpc"
    p = [f"token:{cfg['rpcSecret']}"] + (params or [])
    body = json.dumps({"jsonrpc": "2.0", "id": "lumina", "method": method, "params": p}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.loads(r.read().decode("utf-8")).get("result")

def read_mem():
    total = avail = 0
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    total = int(line.split()[1]) * 1024
                elif line.startswith("MemAvailable:"):
                    avail = int(line.split()[1]) * 1024
    except Exception:
        pass
    return total, max(0, total - avail)

def read_uptime():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return int(float(f.read().split()[0]))
    except Exception:
        return 0

def read_os():
    try:
        with open("/etc/os-release", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("PRETTY_NAME="):
                    return line.split("=", 1)[1].strip().strip('"')
    except Exception:
        pass
    return platform.platform()

def simplify_task(t, targets):
    total = int(t.get("totalLength") or 0)
    done = int(t.get("completedLength") or 0)
    speed = int(t.get("downloadSpeed") or 0)
    gid = t.get("gid")
    name = ""
    bt = t.get("bittorrent") or {}
    if bt.get("info", {}).get("name"):
        name = bt["info"]["name"]
    elif t.get("files"):
        fp = t["files"][0].get("path") or ""
        if fp:
            name = os.path.basename(fp)
        elif t["files"][0].get("uris"):
            name = t["files"][0]["uris"][0].get("uri", "")[:80]
    if not name:
        name = gid or "任务"
    # Propagate target mapping across magnet metadata -> content GID transition!
    target_info = targets.get("gid:" + str(gid))
    if not target_info:
        for prev_gid in (t.get("followedBy") or []):
            pass
    if target_info and bt.get("info", {}).get("name"):
        targets["name:" + bt["info"]["name"]] = target_info
    if t.get("followedBy") and target_info:
        for next_gid in t["followedBy"]:
            targets["gid:" + str(next_gid)] = target_info
    return {
        "gid": gid,
        "name": name,
        "status": t.get("status"),
        "totalLength": total,
        "completedLength": done,
        "downloadSpeed": speed,
        "connections": int(t.get("connections") or 0),
        "numSeeders": int(t.get("numSeeders") or 0),
        "errorMessage": t.get("errorMessage") or "",
        "targetStorageName": (target_info or {}).get("storageName", ""),
        "targetPrefix": (target_info or {}).get("prefix", ""),
    }

def collect_tasks(cfg):
    fields = ["gid", "status", "totalLength", "completedLength", "downloadSpeed", "connections", "numSeeders", "files", "bittorrent", "errorMessage", "followedBy"]
    targets = load_json(TARGETS_PATH, {})
    before = json.dumps(targets, sort_keys=True)
    tasks = []
    aria2_ok = True
    try:
        active = rpc_call(cfg, "aria2.tellActive", [fields]) or []
        waiting = rpc_call(cfg, "aria2.tellWaiting", [0, 20, fields]) or []
        stopped = rpc_call(cfg, "aria2.tellStopped", [0, 20, fields]) or []
        for t in stopped:
            st = t.get("status")
            gid = t.get("gid")
            if st in ("complete", "removed") and gid:
                # Skip transient metadata result if followedBy is still transitioning
                if not t.get("followedBy"):
                    try:
                        rpc_call(cfg, "aria2.removeDownloadResult", [gid])
                    except Exception:
                        pass
                continue
            tasks.append(simplify_task(t, targets))
        for t in active + waiting:
            tasks.insert(0, simplify_task(t, targets))
        if json.dumps(targets, sort_keys=True) != before:
            save_json(TARGETS_PATH, targets)
    except Exception:
        aria2_ok = False
    return aria2_ok, tasks

def append_upload_log(msg):
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        with open("/var/log/lumina-upload.log", "a", encoding="utf-8") as f:
            f.write(f"[{ts}] {msg}\\n")
    except Exception:
        pass

def run_extract_job(cmd):
    src_sid = cmd.get("storageId") or ""
    src_bucket = cmd.get("bucket") or ""
    key = (cmd.get("key") or "").lstrip("/")
    fname = cmd.get("fileName") or os.path.basename(key) or "archive.zip"
    dest_sid = cmd.get("destStorageId") or src_sid
    dest_bucket = cmd.get("destBucket") or src_bucket
    dest_prefix = (cmd.get("destPrefix") or "").strip("/")
    password = cmd.get("password") or ""
    src_remote = f"lumina_{src_sid}:{src_bucket}/{key}"
    dest_remote = f"lumina_{dest_sid}:{dest_bucket}" + (f"/{dest_prefix}" if dest_prefix else "")

    base_tmp = "/opt/lumina-dl/extract_tmp"
    os.makedirs(base_tmp, exist_ok=True)
    workdir = tempfile.mkdtemp(prefix="job_", dir=base_tmp)
    try:
        archive_path = os.path.join(workdir, fname)
        out_dir = os.path.join(workdir, "out")
        os.makedirs(out_dir, exist_ok=True)

        append_upload_log(f"[解压] 开始拉取: {key} -> {dest_remote}")
        p_dl = subprocess.run(
            ["rclone", "copyto", src_remote, archive_path, "--config", RCLONE_CONF, "--retries", "3"],
            capture_output=True, text=True
        )
        if p_dl.returncode != 0:
            raise RuntimeError(f"拉取压缩包失败: {(p_dl.stderr or p_dl.stdout)[-300:]}")

        low = fname.lower()
        extract_cmd = None
        if shutil.which("7z") and not low.endswith((".tar.gz", ".tgz", ".tar.bz2", ".tar.xz", ".tar")):
            extract_cmd = ["7z", "x", "-y", f"-o{out_dir}"]
            if password:
                extract_cmd.append(f"-p{password}")
            extract_cmd.append(archive_path)
        elif low.endswith((".tar.gz", ".tgz", ".tar.bz2", ".tar.xz", ".tar")):
            extract_cmd = ["tar", "-xf", archive_path, "-C", out_dir]
        elif low.endswith(".zip") and shutil.which("unzip"):
            extract_cmd = ["unzip", "-o"]
            if password:
                extract_cmd.extend(["-P", password])
            extract_cmd.extend([archive_path, "-d", out_dir])
        elif low.endswith(".rar") and shutil.which("unrar"):
            extract_cmd = ["unrar", "x", "-y"]
            if password:
                extract_cmd.append(f"-p{password}")
            extract_cmd.extend([archive_path, out_dir + "/"])
        elif shutil.which("7z"):
            extract_cmd = ["7z", "x", "-y", f"-o{out_dir}"]
            if password:
                extract_cmd.append(f"-p{password}")
            extract_cmd.append(archive_path)
        else:
            raise RuntimeError("VPS 缺少解压工具，请执行: apt install -y p7zip-full unzip")

        append_upload_log(f"[解压] 正在解压: {fname}")
        p_ex = subprocess.run(extract_cmd, capture_output=True, text=True)
        if p_ex.returncode != 0:
            raise RuntimeError(f"解压失败: {(p_ex.stderr or p_ex.stdout)[-300:]}")

        try:
            os.remove(archive_path)
        except Exception:
            pass

        append_upload_log(f"[解压] 正在上传解压结果 -> {dest_remote}")
        p_up = subprocess.run(
            ["rclone", "copy", out_dir, dest_remote, "--config", RCLONE_CONF, "--transfers", "4", "--retries", "3"],
            capture_output=True, text=True
        )
        if p_up.returncode != 0:
            raise RuntimeError(f"上传解压文件失败: {(p_up.stderr or p_up.stdout)[-300:]}")

        append_upload_log(f"[解压] 完成并已清理本地临时文件: {fname} -> {dest_remote}")
    except Exception as e:
        append_upload_log(f"[解压失败] {fname}: {e}")
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

def exec_cmd(cfg, cmd):
    ctype = cmd.get("type")
    if ctype == "extract":
        threading.Thread(target=run_extract_job, args=(cmd,), daemon=True).start()
        return
    if ctype == "addUri":
        uri = (cmd.get("uri") or "").strip()
        if not uri:
            return
        gid = rpc_call(cfg, "aria2.addUri", [[uri], {"dir": cfg["downloadDir"]}])
        if gid and (cmd.get("storageId") or cmd.get("prefix") is not None):
            targets = load_json(TARGETS_PATH, {})
            targets["gid:" + str(gid)] = {
                "storageId": cmd.get("storageId") or cfg.get("defaultStorageId") or "",
                "storageName": cmd.get("storageName") or "",
                "bucket": cmd.get("bucket") or cfg.get("defaultBucket") or "",
                "prefix": cmd.get("prefix") if cmd.get("prefix") is not None else cfg.get("targetPrefix", ""),
            }
            # Keep map bounded
            if len(targets) > 200:
                keys = list(targets.keys())[-150:]
                targets = {k: targets[k] for k in keys}
            save_json(TARGETS_PATH, targets)
    elif ctype == "pause" and cmd.get("gid"):
        rpc_call(cfg, "aria2.forcePause", [cmd["gid"]])
    elif ctype == "resume" and cmd.get("gid"):
        rpc_call(cfg, "aria2.unpause", [cmd["gid"]])
    elif ctype == "remove" and cmd.get("gid"):
        try:
            rpc_call(cfg, "aria2.forceRemove", [cmd["gid"]])
        except Exception:
            pass
        try:
            rpc_call(cfg, "aria2.removeDownloadResult", [cmd["gid"]])
        except Exception:
            pass

def read_upload_log_tail():
    try:
        with open("/var/log/lumina-upload.log", "r", encoding="utf-8", errors="ignore") as f:
            return "".join(f.readlines()[-14:])
    except Exception:
        return ""

def read_net_bytes():
    rx = tx = 0
    try:
        with open("/proc/net/dev", "r", encoding="utf-8") as f:
            for line in f.readlines()[2:]:
                if ":" not in line:
                    continue
                iface, rest = line.split(":", 1)
                iface = iface.strip()
                if iface == "lo" or iface.startswith(("docker", "veth", "br-", "virbr", "tun", "tap")):
                    continue
                cols = rest.split()
                if len(cols) >= 9:
                    rx += int(cols[0])
                    tx += int(cols[8])
    except Exception:
        pass
    return rx, tx

_cached_ip = ""
_cached_ip_at = 0

def read_public_ip():
    global _cached_ip, _cached_ip_at
    now = time.time()
    if _cached_ip and now - _cached_ip_at < 600:
        return _cached_ip
    # Always prefer IPv4; only fall back to IPv6 if no IPv4 is available
    for url in ("https://api4.ipify.org", "https://ipv4.icanhazip.com", "https://api64.ipify.org"):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "lumina-agent/2.0"})
            with urllib.request.urlopen(req, timeout=4) as r:
                ip = r.read().decode("utf-8").strip()
                if ip and len(ip) <= 45:
                    _cached_ip = ip
                    _cached_ip_at = now
                    return ip
        except Exception:
            continue
    return _cached_ip

def main():
    os_name = read_os()
    hostname = socket.gethostname()
    prev_rx = prev_tx = 0
    prev_ts = 0.0
    while True:
        try:
            cfg = load_json(CFG_PATH, {})
            if not cfg.get("serverUrl") or not cfg.get("agentToken"):
                time.sleep(5)
                continue
            mem_total, mem_used = read_mem()
            try:
                du = shutil.disk_usage(cfg["downloadDir"])
                disk_total, disk_used = du.total, du.used
            except Exception:
                disk_total = disk_used = 0
            try:
                load1 = os.getloadavg()[0]
            except Exception:
                load1 = 0.0
            now_ts = time.time()
            rx_total, tx_total = read_net_bytes()
            if prev_ts > 0 and now_ts > prev_ts and rx_total >= prev_rx and tx_total >= prev_tx:
                dt = now_ts - prev_ts
                rx_speed = int((rx_total - prev_rx) / dt)
                tx_speed = int((tx_total - prev_tx) / dt)
            else:
                rx_speed = tx_speed = 0
            prev_rx, prev_tx, prev_ts = rx_total, tx_total, now_ts
            aria2_ok, tasks = collect_tasks(cfg)
            payload = {
                "nodeId": cfg["nodeId"],
                "name": cfg.get("nodeName") or hostname,
                "hostname": hostname,
                "ip": read_public_ip(),
                "os": os_name,
                "cpuCores": os.cpu_count() or 1,
                "load1": round(load1, 2),
                "memTotal": mem_total,
                "memUsed": mem_used,
                "diskTotal": disk_total,
                "diskUsed": disk_used,
                "netRxTotal": rx_total,
                "netTxTotal": tx_total,
                "netRxSpeed": rx_speed,
                "netTxSpeed": tx_speed,
                "uptime": read_uptime(),
                "aria2Active": aria2_ok,
                "defaultStorageId": cfg.get("defaultStorageId", ""),
                "targetPrefix": cfg.get("targetPrefix", ""),
                "tasks": tasks,
                "uploadLog": read_upload_log_tail(),
            }
            req = urllib.request.Request(
                cfg["serverUrl"] + "/api/agent/heartbeat",
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer " + cfg["agentToken"],
                    "User-Agent": "lumina-agent/2.0",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if isinstance(data.get("storages"), list) and data["storages"]:
                    sync_rclone_conf(data["storages"])
                for cmd in data.get("commands") or []:
                    try:
                        exec_cmd(cfg, cmd)
                    except Exception as ce:
                        print("cmd error:", ce, flush=True)
        except Exception as e:
            print("heartbeat error:", e, flush=True)
        time.sleep(INTERVAL_SEC)

if __name__ == "__main__":
    main()
AGENT_EOF
chmod +x "$BASE_DIR/agent.py"

cat > /etc/systemd/system/lumina-agent.service <<EOF
[Unit]
Description=Lumina Drive Multi-S3 Probe & Task Agent
After=network-online.target lumina-aria2.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 \${BASE_DIR}/agent.py
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable lumina-agent >/dev/null 2>&1
systemctl restart lumina-agent
sleep 1

echo "[7/7] 部署完成！Aria2: $(systemctl is-active lumina-aria2 || echo unknown) · 探针 Agent: $(systemctl is-active lumina-agent || echo unknown)"
echo "=================================================="
echo "  控制台地址   : \${SERVER_URL}"
echo "  默认上传目录 : /\${TARGET_PREFIX:-（根目录）}"
echo "  Aria2 RPC    : http://<你的VPS_IP>:\${RPC_PORT}/jsonrpc"
echo "  RPC 密钥     : \${RPC_SECRET}"
echo "  快捷命令     : lumina-add \"磁力链接\"  |  lumina-status"
echo "=================================================="
`;
}
