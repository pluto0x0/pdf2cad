# CADFlow 2.2.1 · 视觉重建与项目管理

由视觉模型根据图纸生成二维参数草图。支持矢量 PDF、扫描 PDF、PNG 和 JPEG。启用 AI 时默认走视觉重建。Windows 桌面版保存成功后，点击「打开文件」使用系统默认应用，或点击「打开所在目录」在资源管理器中选中导出的文件。浏览器版通过浏览器下载列表管理文件。

1. 在「进阶设置」选择 ChatGPT 或本机 API，打开图纸，框选轮廓和尺寸，或保留整页。
2. 模型读取选区图像，可参考 PDF 文字、圆和闭合轮廓摘要。输出参数、证据与限定的绘图指令，默认使用 Python 风格绘图 DSL。
3. 本机展开公式和阵列，使用 libslvs 求解各几何子系统。圆角和长圆孔包含相切关系，一般路径按公式定位。失败时允许模型修正一次。默认再把求解后的几何与原图一起送审。复核失败时保留有效初稿并显示原因。
4. 在「参数与复核」查看证据和绘图指令，修改驱动尺寸或保存 JSON 工程。DXF 和 DWG 使用原生几何与 DIMENSION，公制内螺纹的内圈位于 GEOMETRY 层，270° 外弧位于 THREAD 层，分度圆位于 CONSTRUCTION 层。标注统一为洋红色。纯几何导出省略构造圆和螺纹外弧。
5. 在转换设置中可单独关闭矢量参考、视觉复核、视觉重建或 AI。关闭视觉重建后恢复 1.x 矢量修复。纯本机模式只处理矢量图和已保存的工程。

在「进阶设置」可以切换绘图引擎。使用 DSL 时，模型可引用原图尺寸、锚点和孔阵列，用路径、圆角、倒角等特征描述零件。参数变化后重新构造并求解。自动修复和复核只返回需替换的片段。源码由隔离的求解进程逐项解释，程序不会运行模型生成的 Python 脚本。DSL 无法解析或修复后仍无法求解时，当前页自动改用 JSON 重新生成。详见[语法与限制](使用说明.md#绘图-dsl)。

在起始页按 **Ctrl + V** 可粘贴截图或复制的图纸文件。点击「新建会话」回到起始页。左侧「历史项目」可切换、搜索、重命名和删除项目。原图副本、选区和编辑记录自动保存在本机 `%LOCALAPPDATA%\CADFlow\projects.sqlite3`。分发程序时请勿附带此文件。

模型可能漏画、误读尺寸或混淆投影与实体。导出的 JSON 工程只存选用的几何、参数和复核记录，不保存原图。局部子系统自由度为零不保证设计正确。请核对比例、孔位、轮廓、上下偏差和投影，再决定是否用于加工。详见[使用说明](使用说明.md)。

## Windows 桌面版

[下载最新稳定版](https://github.com/pluto0x0/pdf2cad/releases/latest) · [Windows 打包记录](https://github.com/pluto0x0/pdf2cad/actions/workflows/windows.yml)

桌面应用内置 Python、libslvs 和 ACadSharp，使用 WebView2 显示本机工作台。运行 `Build-Windows.cmd` 构建 EXE 和便携 ZIP，详见[桌面版说明](desktop/桌面版说明.md)。

点击右下角版本号检查更新。桌面版默认每天首次启动时查询 GitHub 公开版本信息，可在更新窗口关闭。源码版只在手动检查时联网。更新检查不会发送图纸、审查凭据或账户信息。

带应用内更新的单文件版可直接点击「下载更新」，保存工程后点击「重启并更新」。程序会核对 GitHub 稳定版的 SHA-256 和程序版本，替换原路径的 EXE 并保留旧版备份。v1.0.1 及更早的正式版需要先手动换用一次带更新器的 EXE。便携 ZIP 和源码版仍手动更新。

## 快速开始

1. 在 Windows x64 安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)，克隆本仓库或解压源码。
2. 双击 `Start-CADFlow.cmd`。首次启动会联网安装 Python 3.12 和依赖。保持窗口打开，访问 [本机工作台](http://127.0.0.1:8732/)。
3. 点击「试用示例」或拖入 PDF，在默认流程中选择「保留整页并转换」，或用矩形、自由路径多次圈选后点击「确认选区并转换」。只保留完整落在选区并集内的图元。预览后即可下载 DXF。需要 DWG 时先运行 `Install-DWG.cmd`，它会下载并校验 ACadSharp 及其依赖，在本地构建写入器。从旧源码更新后请重新运行此脚本。
4. 在进阶面板调整区域、比例、几何、尺寸关联和导出版本。要继续编辑约束，请另存参数工程 JSON。DXF 中的原生 DIMENSION 对象只表示标注，求解关系保存在工程中。

## AutoCAD 文件版本

DXF 和 DWG 默认输出 AutoCAD 2007（AC1021）。在首页「进阶设置」或「标注与导出」中切换到 AutoCAD 2010（AC1024）或 2013（AC1027）。设置适用于当前会话的所有导出方式，重启后恢复 2007。切换格式不会改变尺寸、求解参数或图层。旧 DXF 和 DWG 需要从原 PDF 或参数工程重新导出。

## 用 ChatGPT 订阅审图

点击工作台右上角的 **Continue with ChatGPT**，在 OpenAI 页面登录并选择工作区，确认允许 CADFlow 使用套餐。支持范围以账户资格及工作区策略为准。无需提供 API Key。首次授权会为该账户和工作区[动态注册客户端](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)，请让每位用户在自己的电脑上分别登录。

- 登录成功后打开 PDF，默认在确认保留范围后自动运行审查。可以从「进阶设置」关闭自动审查，从「审查账户」切换账户、切回仅本机处理或退出。错误或额度不足时，保留本地结果，不自动切换计费方式。[管理 ChatGPT 用量](https://chatgpt.com/settings/usage)
- 后端通过 `http://127.0.0.1:8732/auth/callback` 接收 OAuth 回调。Windows DPAPI 加密的账户记录保存在 `%LOCALAPPDATA%\CADFlow\accounts.dpapi`。退出时尝试撤销会话并清除本机令牌，保留注册映射用于重新登录。不要分发此文件。
- 也可将 `config.example.json` 复制为 `config.local.json`，配置本机 OpenAI 兼容接口的密钥，选择「本机 API」。两种审查来源互相独立。
- 在 Windows 上运行 `.\.venv\Scripts\python.exe -B -m unittest test_siwc` 可离线验证授权流程。登录按钮使用 [OpenAI 提供的品牌图标](https://developers.openai.com/assets/siwc/sign-in-buttons/chatgpt-logo-white.svg)。

## GPT 网络诊断

点击右上角「ChatGPT 套餐」或「本机 API」，选择「测试 GPT 输出」。应用会重新获取模型列表，通过当前服务发送一条简短文本请求，并校验完整的结构化输出。测试可能消耗少量额度，不发送图纸，不自动切换账户或服务。成功和失败时都可以点击「复制诊断报告」。

## 1.x 矢量模式的批量审图

默认每次最多审查 16 项，最多 3 个请求并发。视图、弧段和阵列在原图上共同编号，小圆角附局部放大图。尺寸读数与线组共享拼图。尺寸关联在初审后按最新几何生成，每张高清拼图保留至多 6 个局部视图，单次请求最多携带 3 张拼图及 1 张定位图。各类请求只发送相关的任务规则。独立查漏对照原图与重建结果，不提供候选读数。

## 数据和适用范围

- 本地转换无需 AI。可选的 AI 审查会发送当前页或选区图像、局部图和候选数据。原图可能包含隐藏图层。详见[使用说明](使用说明.md)。
- 仅供单用户在本机使用，请勿将端口开放到网络。不要提交本机配置、私有图纸、工程 JSON 和导出文件。
- 扫描件需要启用视觉重建。多视图、不同比例、断线和字形可能造成误判。加工前请核对关键尺寸、孔位、轮廓闭合和公差。

## 发布新版本

推送到 main 或手动运行 CADFlow Windows 工作流会构建并测试 Windows x64 包，测试产物保留 14 天。只有推送与根目录 `VERSION` 匹配的稳定标签时才会发布 GitHub Release。将 `VERSION` 改为新版本号，提交并推送到 main，确认构建通过后执行以下命令。

```powershell
$tag = 'v' + (Get-Content -Raw VERSION).Trim()
git tag -a $tag -m "CADFlow $tag"
git push origin "refs/tags/$tag"
```

发布步骤使用 GitHub 自动提供的短期令牌，仅发布任务需要 contents 写权限。生成的 EXE、便携包、源码及 SHA256SUMS.txt 均可公开下载。Windows 用户可通过 `Get-FileHash .\CADFlow.exe -Algorithm SHA256` 核对文件。当前构建未配置代码签名。

## 验证

安装 Node.js 并完成首次启动后，在仓库目录运行 `.\.venv\Scripts\python.exe -B regression.py`，检查内置图纸、几何求解和 DXF 回读。安装 DWG 组件后还会验证 DWG 回读。若已安装 AutoCAD，可设置环境变量 `CADFLOW_ACCORE` 指向 `accoreconsole.exe`，再运行回归测试以独立执行 AUDIT 并比对 AutoCAD 另存的 DXF。

项目采用 [GNU AGPL v3](LICENSE)。第三方依赖遵循各自的许可证，图标见 [Lucide 许可](Lucide-LICENSE.txt)。
