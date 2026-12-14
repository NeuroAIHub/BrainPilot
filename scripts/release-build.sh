#!/usr/bin/env bash
# Release image build — 读 release-images.sh 清单循环构建，打 latest + 版本号两 tag。
# 用法:
#   bash scripts/release-build.sh                 # 构建全部镜像
#   bash scripts/release-build.sh sandbox         # 只构建名字含 "sandbox" 的镜像（子集）
#   bash scripts/release-build.sh main sandbox-gpu # 多个子集
#   bash scripts/release-build.sh --no-latest     # 只打版本号 tag，不动本地 latest
# 环境变量 RELEASE_TAG_LATEST=0 与 --no-latest 等价；默认（不设/为 1）仍打 latest + 版本号。
# 镜像源/代理来自 release-mirrors.local.sh（不提交），无则用官方源默认。
set -euo pipefail
cd "$(dirname "$0")/.."

source scripts/release-images.sh
# 镜像源外置：本地文件存在则覆盖官方源默认值（设 PIP_INDEX_URL/APT_MIRROR/NPM_REGISTRY 等）
[ -f scripts/release-mirrors.local.sh ] && source scripts/release-mirrors.local.sh

VERSION="$(node -p "require('./package.json').version")"
PROXY="${BUILD_PROXY:-http://127.0.0.1:7890}"

# latest tag 开关。rc/preview 在生产机上本地构建时必须关掉，否则会改掉生产机
# 已有的 latest 指向。CLI 参数与环境变量都支持：环境变量便于把设置透传给
# 间接调用方，参数便于操作员在命令行上显式声明。
TAG_LATEST=1
case "${RELEASE_TAG_LATEST:-1}" in
  0|false|no) TAG_LATEST=0 ;;
  1|true|yes|"") TAG_LATEST=1 ;;
  *) echo "RELEASE_TAG_LATEST 只接受 0/1（当前: $RELEASE_TAG_LATEST）" >&2; exit 2 ;;
esac
IMAGE_FILTERS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-latest) TAG_LATEST=0; shift ;;
    --) shift; IMAGE_FILTERS+=("$@"); break ;;
    -*) echo "未知参数: $1" >&2; exit 2 ;;
    *) IMAGE_FILTERS+=("$1"); shift ;;
  esac
done

# 子集匹配：无参数=全建；有参数=镜像名包含任一参数子串才建
_matches() { # _matches <镜像名> <参数...>
  local name="$1"; shift
  local pat
  for pat in "$@"; do [[ "$name" == *"$pat"* ]] && return 0; done
  return 1
}

# 经典构建器：BuildKit 镜像解析器不吃 dockerd 的 systemd 代理、直连被墙的 Docker Hub；
# 经典构建器走守护进程代理路径（已验证 docker pull 可用）。这些 Dockerfile 无 BuildKit 专属语法。
# 注：DOCKER_BUILDKIT=0 必须内联给 sudo —— sudo 会清环境变量，export 不生效。
COMMON=(
  --network=host
  --build-arg "HTTP_PROXY=${PROXY}"
  --build-arg "HTTPS_PROXY=${PROXY}"
  --build-arg "NPM_REGISTRY=${NPM_REGISTRY:-}"
  --build-arg "APT_MIRROR=${APT_MIRROR:-}"
  --build-arg "PIP_INDEX_URL=${PIP_INDEX_URL:-}"
  --build-arg "PIP_EXTRA_INDEX_URL=${PIP_EXTRA_INDEX_URL:-}"
  --build-arg "TORCH_WHEEL_BASE=${TORCH_WHEEL_BASE:-}"
)

echo "==> version=${VERSION} proxy=${PROXY} (mirrors: pip=${PIP_INDEX_URL:-官方} apt=${APT_MIRROR:-官方})"

built=()
for entry in "${RELEASE_IMAGES[@]}"; do
  IFS='|' read -r name dockerfile target <<< "$entry"
  if [ ${#IMAGE_FILTERS[@]} -gt 0 ] && ! _matches "$name" "${IMAGE_FILTERS[@]}"; then
    echo "==> skip $name (不匹配子集)"
    continue
  fi
  # gpu runtime 镜像的 Dockerfile gpu stage `FROM <ghcr 全路径>:<tag>` 引用 base。
  # 故必须保证「ghcr 全路径」的 base 镜像在本地存在，FROM 才命中本地、不去拉远端。
  # 优先用本地构建的短名 base（release-gpu-base.sh build 产物）retag；否则 pull ghcr。
  if [ "$target" = "gpu" ]; then
    _ghcr_base="$(remote_repo "$GPU_BASE_IMAGE" "ghcr.io/neuroaihub" "flat"):${GPU_BASE_TAG}"
    if ! sudo docker image inspect "$_ghcr_base" >/dev/null 2>&1; then
      if sudo docker image inspect "${GPU_BASE_IMAGE}:${GPU_BASE_TAG}" >/dev/null 2>&1; then
        # 本地有短名 base（刚 build 出、未推）→ retag 成 FROM 用的 ghcr 路径
        sudo docker tag "${GPU_BASE_IMAGE}:${GPU_BASE_TAG}" "$_ghcr_base"
        echo "==> 用本地 base retag 为 $_ghcr_base（供 FROM 命中本地）"
      else
        echo "==> base 镜像本地缺失，尝试 pull $_ghcr_base …"
        if ! sudo docker pull "$_ghcr_base" 2>/dev/null; then
          echo "!!! 缺 GPU base 镜像且无法 pull。先构建 base：" >&2
          echo "      bash scripts/release-gpu-base.sh build" >&2
          echo "    然后重跑本命令。跳过 $name。" >&2
          continue
        fi
      fi
    fi
  fi
  target_arg=(); [ -n "$target" ] && target_arg=( --target "$target" )
  tag_args=( -t "$name:$VERSION" )
  tag_desc="$VERSION"
  if [ "$TAG_LATEST" -eq 1 ]; then
    tag_args=( -t "$name:latest" "${tag_args[@]}" )
    tag_desc="latest, $VERSION"
  fi
  echo "==> building $name (tags: $tag_desc${target:+, target=$target})"
  # `${arr[@]+...}` keeps empty target_arg safe under `set -u` on bash 3.2 (macOS).
  sudo DOCKER_BUILDKIT=0 docker build "${COMMON[@]}" ${target_arg[@]+"${target_arg[@]}"} \
    -f "$dockerfile" "${tag_args[@]}" .
  built+=("$name")
done

echo "==> BUILD DONE: ${built[*]:-(无匹配镜像)}"
sudo docker images | grep -E 'brainpilot-(main|sandbox)' || true
