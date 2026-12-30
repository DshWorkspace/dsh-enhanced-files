# 构建与发布

使用 Node.js 26.13.1，在项目根目录运行 `npm ci`、`npm test` 和 `npm run package:plugin`，可安装的 `.tgz` 会出现在 `artifacts/`。

本项目与 `dsh-simplify-path` 保留共同的 Git 历史，仓库、版本号、标签和 npm 包各自独立。GitHub Actions 在每次推送时运行同样的命令。分支推送上传 Nightly 包。推送与 `package.json` 版本匹配的 `v<版本>` 标签时，工作流把同一个包发布到 npm 和 GitHub Release。

发版时将本版中文更新说明写入 `.github/releases/v<版本>.md`，随版本号一并提交。GitHub Release 正文取自标签对应提交中的这份文件。文件缺失或仅含空白时，标签构建失败，GitHub Release 和 npm 均不发布。

发版前通过 [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) 授权 `DshWorkspace/dsh-enhanced-files` 的 `build.yml` 直接发布，新绑定须在两天内完成首次发布，无需长期令牌。仅首次建包时将 GitHub 仓库变量 `SKIP_NPM_PUBLISH` 设为 `true`，手动发布 GitHub Release 的安装包。完成绑定后删除该变量，后续标签自动发布。

## 目录选择交互对比

根目录依赖就绪后，在 `docs/experiments/directory-picker` 运行 `npm ci` 和 `npm run build`，用浏览器打开仓库下的 `artifacts/directory-picker/index.html`。页面用示例数据比较三种点击方式，不连接 DSH，也不随插件发布。指定 `CHROMIUM_BIN` 或 `FIREFOX_BIN` 后在同一目录运行 `npm test`。

## 隔离浏览器验收

先生成安装包，再运行 `npm run test:web`。指定 `DSH_BIN` 为目标版本的 dsh 可执行文件，`CHROMIUM_BIN` 为 Chromium 可执行文件。脚本在本项目的 `.runtime` 下创建独立 Profile，使用本地模型响应并在退出时清理。目录系统打开操作在浏览器拦截，核对请求目标和进入、定位的区别。打开方式测试模拟 Windows 桌面和应用列表，核对刷新页面和切换主机时的查询次数，并验证手动刷新、后台更新与失败时的菜单行为。

用同一份安装包分别在 DSH `0.3.0-rc.2` 和 `0.4.0-rc.1` 验收。构建依赖锁定的目录选择器和独立浏览控制器随客户端打包，不要求运行中的宿主导出这些模块。

- 指定 `CODEX_PACK` 为 dsh-for-codex 普通版安装包，额外检查 Codex 与聚合模式。
- 工作区标记随完整测试检查文件树、独立目录及搜索。用 `PICKER_ONLY=1` 验证跨窗口增量和深浅主题，配合 `CODEX_PACK` 检查空项目多根及聚合去重。
- 设置 `PICKER_ONLY=1` 单独检查目录选择器，额外重放四个双栏任务并核对实际提交路径，验证双栏滚动、慢请求、不可读父层、大目录截断和编辑取消。此时可指定 `FIREFOX_BIN` 改用 Firefox。指定 `SEARCH_EVERYWHERE_PACK` 为 Search Everywhere 安装包检查斜杠按键共存，`PICKER_CAPTURE=1` 在 `.runtime` 保存布局截图。
- 指定 `FIREFOX_BIN` 为 Playwright 对应的 Firefox 可执行文件，额外在 Firefox 检查原生 Markdown 预览。
- 设置 `FILE_MODE_ONLY=1` 单独检查文件操作模式，验证本机和远程切换、APK 原始字节、主机操作目标和可选分享服务。检查 VS Code 的主机探测和访问限制，模拟只有 Windows 能找到 VS Code 的情况，拦截目录、会话和文件的启动请求。DSH 0.4 可指定 `MOBILE_PACK` 为 dsh-mobile 安装包，在手机视口检查 WebView 分享取消与保存。
- 指定 `GLOBAL_TERMINAL_PACK` 为全局终端安装包，检查侧栏目录到真实终端的启动位置、进程独立性和失效目录。未指定时检查独立安装不显示该操作。
- 指定 `REINSTALL_PROJECT` 为已运行 `npm run package:plugin` 的 dsh-plugin-reinstall 源码目录，复用其测试包验证右键直接安装、启用、同版本重装和不同路径升级后的实际运行结果。
- 指定 `LEGACY_PACK` 为 dsh-simplify-path 安装包，检查两插件共存。设置 `STATIC_HTML=1` 在测试 Profile 中关闭代码工作视图，验证静态 HTML 沙箱。
