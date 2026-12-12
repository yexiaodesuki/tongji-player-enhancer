# 同济培训播放器增强脚本（Tongji Player Enhancer）

一个面向同济大学入党积极分子培训平台课程学习的 Tampermonkey 播放器增强脚本。目标是改善课程视频的播放控制体验，减少重复手动操作。

> **非官方项目声明**
>
> 本项目由个人开发者维护，与同济大学及其培训平台无官方隶属、合作或背书关系。请遵守学校及培训平台的学习、考核和使用规定。本脚本不伪造学习记录、不绕过登录，也不保证平台一定认可特定倍速下的学习时长或完成状态。

## 功能

- **最高 16 倍速**：提供 0.5x～16x 常用速度选项，记忆上次选择。
- **自动播放下一集**：视频自然结束后，从播放列表定位下一集并跳转。
- **后台暂停恢复**：检测到页面失焦或最小化隐藏或者被遮挡发生暂停时，保持持续播放。
- **音量控制**：可调节音量，默认自动调成静音，并记住上次设置。
- **悬浮控制面板**：显示当前播放状态、目标/实际倍速、时间进度和功能开关。

## 适用范围

目前脚本的匹配范围为：

```text
https://rdjy.tongji.edu.cn/jjfz/play*
```

主要针对同济培训平台当前使用的播放器页面编写。网站 DOM、播放器或 P2P 模块更新后，部分功能可能需要适配。

## 安装

### 方式一：Tampermonkey 手动安装

1. 使用 Chrome 或 Edge 打开浏览器。
2. 安装并启用 [Tampermonkey](https://www.tampermonkey.net/)。
3. 点击浏览器工具栏中的 Tampermonkey 图标，进入“管理面板”。
4. 点击“添加新脚本”。
5. 打开本仓库中的 `Tongji_Player_Enhancer_Pro.user.js`，复制全部内容。
6. 粘贴到 Tampermonkey 编辑器，按 `Ctrl + S` 保存。
7. 打开同济培训视频页面并刷新。

### 方式二：从 GitHub 安装

仓库发布后，可以打开脚本文件的 **Raw** 页面。若浏览器已安装 Tampermonkey，通常会提示安装用户脚本。

脚本 Raw 地址（将 `YOUR_GITHUB_USERNAME` 替换为仓库所有者用户名）：

```text
https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/tongji-player-enhancer/main/Tongji_Player_Enhancer_Pro.user.js
```

如需 Tampermonkey 自动检查更新，可在脚本头部补充以下元数据，并将用户名替换为真实值：

```javascript
// @updateURL   https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/tongji-player-enhancer/main/Tongji_Player_Enhancer_Pro.user.js
// @downloadURL https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/tongji-player-enhancer/main/Tongji_Player_Enhancer_Pro.user.js
```

## 使用说明

安装并刷新视频页面后，右下角会出现悬浮控制面板。

| 设置 | 默认值 | 说明 |
|---|---:|---|
| 播放速度 | 2x | 可在面板选择 0.5x～16x；会记住选择 |
| 音量 | 0% | 默认静音，适合浏览器允许的静音自动播放；可拖动音量滑块 |
| 自动播放下一集 | 开启 | 当前视频自然结束后定位并跳转下一集 |
| 后台暂停时自动恢复 | 开启 | 检测到后台暂停后尝试调用 `video.play()` 恢复 |

### 关于自动播放

浏览器可能限制未经用户手势的有声自动播放。脚本会尝试正常播放；若浏览器拒绝有声自动播放，会尝试静音播放。若浏览器连静音自动播放也拒绝，仍需用户手动点击一次播放按钮。

### 关于后台播放

网页脚本不能突破浏览器对页面的完全冻结、操作系统休眠或浏览器进程被挂起等限制。后台恢复属于尽力尝试，不保证在所有节能策略下持续运行。

### 关于 16 倍速

P2P 兼容层只针对调用栈中包含 `xgplayer-p2p.min.js`、且目标速度高于 2x 时写入 1x～2x 的情况进行处理。它不会修改网站服务器端代码。

16x 下可能更容易出现缓冲不足、音画不同步或解码压力。实际播放速度还受网络、媒体分片、浏览器和设备性能影响。面板中的目标速度与实际速度应分别理解。

## 隐私与权限

- 使用 `@grant none`，不申请 Tampermonkey 特权 API。
- 不向第三方服务器发送用户数据，不包含统计、广告或遥测代码。
- 播放速度、音量和开关偏好保存在当前站点的 `localStorage`。
- 自动下一集的一次性目标标记保存在当前标签页的 `sessionStorage`。
- 脚本只在元数据中声明的同济培训视频页面运行。

## 常见问题

### 1. 页面没有出现悬浮面板

- 检查 Tampermonkey 是否启用。
- 检查脚本是否启用、是否保存。
- 确认当前页面地址匹配 `rdjy.tongji.edu.cn/jjfz/play`。
- 刷新页面后打开开发者工具 Console，查看是否有脚本语法错误。

### 2. 自动下一集提示无法定位当前集

- 确认页面右侧/下方存在播放列表。
- 查看 Console 中的 `[同济增强] 当前集识别失败` 诊断信息。
- 网站可能调整了播放列表结构或“正在播放”文字，需要更新选择器适配。

### 3. 长视频仍然只能 2x

- 确认当前视频使用的 P2P 模块仍为 `xgplayer-p2p.min.js`。
- 查看 Console 是否出现 `[同济增强] P2P 倍速覆盖已拦截`。
- 可在 Console 中查看：

```javascript
window.__tjPlayerEnhancerDiagnostics
```

其中包含目标倍速、实际倍速、P2P 拦截统计和自动播放开关状态。

### 4. 后台播放仍然暂停

浏览器可能冻结后台页面。可在 Chrome/Edge 的性能或内存节省设置中，将培训网站加入“始终保持活动状态”一类的例外名单。不同浏览器版本的选项名称可能不同。

## 反馈问题

提交 Issue 时请尽量提供：

- 浏览器名称与版本；
- 出问题的页面类型（无需提供个人账号信息）；
- 复现步骤；
- 悬浮面板状态；
- Console 中以 `[同济增强]` 开头的相关日志；
- 必要时提供脱敏后的页面结构截图。

**请勿提交账号密码、Cookie、Authorization 请求头、个人身份信息或完整网络请求 HAR。**

## 版本记录

详见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

本项目采用 MIT License，详见 [LICENSE](LICENSE)。
