#!/usr/bin/env bash
# 拉取 viewmodel 模型（GitHub 上是 Git LFS，必须走 media 端点，raw 只会拿到 130 字节指针）
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets
URL="https://media.githubusercontent.com/media/skyelynwaddell/vector0-godot/HEAD/blender/arms_m4a1.glb"
echo "→ $URL"
curl -fL --progress-bar -o assets/weapon.glb "$URL"
SIZE=$(wc -c < assets/weapon.glb)
if [ "$SIZE" -lt 100000 ]; then
  echo "✗ 文件只有 ${SIZE} 字节，多半拿错了（LFS 指针）"; exit 1
fi
echo "✓ assets/weapon.glb ${SIZE} 字节"
