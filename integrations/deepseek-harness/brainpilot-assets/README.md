# BrainPilot 0.4.1 · 离线公开脑图 / Public maps

下载 `brainpilot-public-maps-0.4.1.html` 后在桌面浏览器中打开，无需账号。搜索 `50291`，点击皮层表面查看工作记忆对比的群体统计值，切到「功能分区」核对同一位置的参考网络。可以旋转、复制引文或导出 PNG。离线页只读，不提供对话、资料上传或模型连接。主动打开外部出处链接需要联网。

Open `brainpilot-public-maps-0.4.1.html` in a desktop browser. No sign-in is required. Search for `50291`, select a point on the working memory map and switch to **Parcels**. You can rotate the view, copy a citation or export a PNG. This read-only file has no chat, upload or model connection. External source links require internet access.

目录收录 121 条记录，其中 16 张图有本地数值。群体统计图近似投影到标准皮层表面，仅供研究与教学。颜色在分区图层表示网络类别。缺失值不能当成零。图值不能用于个人诊断。HCP 3190 和 3142 仅列出处和访问条件。

The catalogue contains 121 records, with local surface values for 16 maps. These are approximate group-level projections for research and teaching. The parcel layer shows network categories. A missing value differs from zero. Do not use the maps for individual diagnosis. HCP 3190 and 3142 are links only.

## 署名和许可 / Attribution and licences

- [Brain Atlas](https://github.com/cYoren/brain-atlas/tree/aa3d85434838833fd5dbc47f8c8e51da63371693) by Gustavo Marcelino (MedHub). See also the [original guide contribution](https://github.com/NeuroAIHub/BrainPilot/pull/606).
- Cite the specific study and source image for each map. For example, [NeuroVault 50291](https://neurovault.org/images/50291/) accompanies [Egli et al.](https://doi.org/10.1523/ENEURO.0222-17.2018). For the parcellation cite [Schaefer et al.](https://doi.org/10.1093/cercor/bhx179).
- 打开「署名与许可」核对所选资料的条件。查看器、标准表面、参考分区和原研究各有相应许可。请保留适用声明。
- The viewer includes separate notices for BrainPilot (AGPL-3.0-only), the JavaScript libraries, Brain Atlas (Apache-2.0), the modified FreeSurfer surface, CBIG parcels and the selected public group maps. Open the licences panel before reuse. Preserve applicable notices and review any additional terms on linked records.

## 复建 / Rebuild

Use the [exact BrainPilot source](https://github.com/NeuroAIHub/BrainPilot/tree/b31e52ba795ed67baa3750927466080d14199c68) and the accompanying `build-public-atlas.cjs` launcher (AGPL-3.0-only). The source tree is `57158e1e8aeeb172abe680e93c69d18774c73ebd`. From a clean checkout with Node.js 24, run the commands below. Set `ATTACHMENTS` to the absolute directory containing this README, the launcher and the checksum file. Dependencies must be installed before the offline build.

```sh
npm ci
mkdir public-maps-output
node "$ATTACHMENTS/build-public-atlas.cjs" "$PWD" "$PWD/public-maps-output"
cd "$ATTACHMENTS"
shasum -a 256 -c SHA256SUMS
```

Compare the hash printed by the build with the HTML entry in `SHA256SUMS`. The script reads the map data from the specified checkout. It does not fetch the linked studies.

## 旧示例 / Earlier study examples

[0.4.0 的示例和许可](https://github.com/NeuroAIHub/BrainPilot/releases/tag/v0.4.0)仅用于复建当时的示例，依赖该版代码、锁文件和 SDK。它们不参与本页的复建。

For the separate 0.4.0 study examples only, use that release's [source](https://github.com/NeuroAIHub/BrainPilot/releases/download/v0.4.0/brainpilot-study-0.4.0-source.tar.gz), [samples](https://github.com/NeuroAIHub/BrainPilot/releases/download/v0.4.0/brainpilot-study-0.4.0-samples.tar.gz), [notice](https://github.com/NeuroAIHub/BrainPilot/releases/download/v0.4.0/NOTICE.md) and [checksums](https://github.com/NeuroAIHub/BrainPilot/releases/download/v0.4.0/SHA256SUMS). Keep the matching 0.4.0 lock and SDK.
