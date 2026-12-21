# CADFlow · PDF 转 CAD

在 Windows 本机把矢量工程图 PDF 转换为可编辑的 DXF，可选导出 DWG。无需安装 AutoCAD。工作台支持分离零件轮廓与标注、恢复圆弧和内孔、按图纸尺寸校准比例，以及使用 libslvs 求解二维参数约束。

## 快速开始

1. 在 Windows x64 安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)，克隆本仓库或解压源码。
2. 双击 `Start-CADFlow.cmd`。首次启动会联网安装 Python 3.12 和依赖。保持窗口打开，访问 [本机工作台](http://127.0.0.1:8732/)。
3. 点击「试用示例」或拖入 PDF，按页预览并下载 DXF。需要 DWG 时先运行 `Install-LibreDWG.cmd`，它会下载并校验 LibreDWG 0.15。
4. 在进阶面板调整区域、比例、几何、尺寸关联和导出版本。要继续编辑约束，请另存参数工程 JSON。DXF 中的原生 DIMENSION 对象只表示标注，求解关系保存在工程中。

## 数据和适用范围

- 本地转换无需 AI。可选的 AI 审查会发送当前页或选区图像、局部图和候选数据。原图可能包含隐藏图层。详见[使用说明](使用说明.md)。
- 仅供单用户在本机使用，请勿将端口开放到网络。不要提交本机配置、私有图纸、工程 JSON 和导出文件。
- 纯扫描件无法直接恢复矢量轮廓。多视图、不同比例、断线和字形可能造成误判。加工前请核对关键尺寸、孔位、轮廓闭合和公差。

## 验证

安装 Node.js 并完成首次启动后，在仓库目录运行 `.\.venv\Scripts\python.exe -B regression.py`，检查内置图纸、几何求解和 DXF 回读。安装 LibreDWG 后还会验证 DWG 回读。

项目采用 [GNU AGPL v3](LICENSE)。第三方依赖遵循各自的许可证，图标见 [Lucide 许可](Lucide-LICENSE.txt)。
