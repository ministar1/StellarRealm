---
name: release
description: Prepare and verify a binary release of ministar1/StellarRealm on GitHub.
---

# 发布 ministar1/StellarRealm

1. 核对版本、对应包的更新日志和目标提交。在仓库根目录运行 `npm run check` 及相关测试。需要先在本地试装时，使用 `npm run release:local`，从仓库外验证打包产物的 `--help`、`--version` 和启动行为。
2. 用户明确要求发布后，确认 `origin` 指向 `ministar1/StellarRealm`。版本准备脚本 `npm run release:patch` 或 `npm run release:minor` 会创建提交、标签并推送。构建失败时可用原标签重新运行 **Build Binaries**。若 GitHub 已有同名发布或草稿，先核对产物与校验和再决定恢复方式。
3. 标签触发 [.github/workflows/build-binaries.yml](../../.github/workflows/build-binaries.yml)。它构建源码归档和各平台 CLI，运行冒烟测试，校验 `SHA256SUMS`，并向当前仓库的 GitHub Releases 发布。
4. 核对发布标签、下载文件和校验和。Nix 有单独的构建流程。此分支的 npm 包保留工作区包名，分发使用本仓库的源码与二进制产物。
