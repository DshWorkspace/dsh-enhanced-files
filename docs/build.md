# 构建与发布

使用 Node.js 26.13.1，在项目根目录运行 `npm ci`、`npm test` 和 `npm run package:plugin`，可安装的 `.tgz` 会出现在 `artifacts/`。

GitHub Actions 在每次推送时运行同样的命令。分支推送上传 Nightly 包。推送与 `package.json` 版本匹配的 `v<版本>` 标签时，工作流把同一个包发布到 npm 和 GitHub Release。

npm 首次发布使用仓库的 `NPM_TOKEN` secret，令牌需有发布权限并允许绕过发布时的 2FA。包创建后，可在 npm 为 `build.yml` 配置 Trusted Publishing，允许直接发布，再移除令牌。npm 发布命令禁用了 provenance，因为包清单未指定 GitHub 仓库地址。 [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)

## 隔离浏览器验收

先生成安装包，再运行 `npm run test:web`。指定 `DSH_BIN` 为目标版本的 dsh 可执行文件，`CHROMIUM_BIN` 为 Chromium 可执行文件。脚本在本项目的 `.runtime` 下创建独立 Profile，使用本地模型响应并在退出时清理。目录系统打开操作在浏览器拦截，核对请求目标和进入、定位的区别。打开方式测试延迟返回应用列表，以验证在请求完成前仍可操作菜单。

- 指定 `CODEX_PACK` 为 dsh-for-codex 普通版安装包，额外检查 Codex 与聚合模式。
- 指定 `REINSTALL_PROJECT` 为已运行 `npm run package:plugin` 的 dsh-plugin-reinstall 源码目录，复用其测试包验证右键安装、启用和同版本覆盖后的实际运行结果。
- 指定 `LEGACY_PACK` 为 dsh-simplify-path 安装包，检查两插件共存。设置 `STATIC_HTML=1` 在测试 Profile 中关闭代码工作视图，验证静态 HTML 沙箱。
