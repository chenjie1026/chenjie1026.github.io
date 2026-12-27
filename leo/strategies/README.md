# 统一星座下的路由策略

这里是 12 个项目在公开平台内实际执行的策略，另 7 个学习策略见 [learning](../learning)。各策略共享 [network.js](../network.js) 的时隙、断链样本、容量和到达流。每次调用返回一条不含重复节点的路径，找不到路时返回空数组。预览单流时无历史记忆，批量仿真才会保留上个时隙的状态。数值受当前星座、负载和随机种子影响。不同论文各自的独立实验结果见 [studies](../studies)，未被用作在线选路的查表数据。

## 浏览器实现与原实验的差异

| 编号和上游版本 | 此处执行的机制 | 模型边界 |
|---|---|---|
| [03 LEO Routing Robustness](https://github.com/zpatronus/Robustness-Analysis-of-LEO-Satellite-Routing/tree/3c178e8d0e88742e3da8a2e64ee71730b5afe561) |优先选空间直线距离更短的邻星，在局部极小点切换为轨道网格贪心，同网格距离时按空间距离打破平局。|固定目的星，使用当前可用边。没有城市的多个出口，也没有特定太阳方向故障场。|
| [04 iSatCR](https://github.com/Shaohua1979/iSatCR/tree/23c7cb006a28bb3c2681e1d8a648c6074374986f) |Dueling DDQN 选择本地处理或下一跳，处理至多一次，仅允许转发到能缩短剩余跳数的邻星。|以流状态构造 65 维合成输入。计算位置可记录在 memory.computeAt 中，跨策略比较只计算网络传输。|
| [05 LEO-Sat-Flow](https://github.com/zhouyou-gu/leo-sat-flow/tree/e6bba756f9bd4075f14e0baa4b1250199e8bcfcd) |价格网络为每条有向边定价，按物理容量乘双向价格和降序贪心匹配，每个端口至多匹配一次。按定价计算最小代价路径。|沿用公共可见边界，按同轨切向及横向的最接近方向分配四个端口，省略原窄指向角限制与全局线性规划。|
| [06 LEOCraft](https://github.com/suvambasak/LEOCraft/tree/4a73b516d14d627b429057357bbc72b350c2ebc3) |Yen 算法生成按长度排序的前 4 条无环路径，选择实际可承载需求最大的候选，相同时取较短者。|每条业务只选择一条路径。原版多商品流线性规划分流需在独立实验下比较。|
| [07 CosmoSim](https://github.com/GT-ANSR-Lab/CosmoSim/tree/57af374432fbde4cd7b1f2dade64095f87296e05) |应急流先占用资源。对每条流先求最大可交付量，再在能承载该流量的边上按最少跳数选路。|把区域级、可拆分的最小费用最大流改为逐流、单路径的分阶段分配。|
| [13 LCSR](https://github.com/ThiruvenkadamT/Lifetime-aware-stable-routing/tree/3d3592ba1ab84b3c2f67544941d89187fb998b7f) |按已分配流和上一时隙尚未重新分配的负载估算利用率。加上四次拥塞惩罚及 5 × (1 − 剩余秒数 / 120) 的寿命惩罚。候选节约的毫秒数乘不超过 40 秒的有效期需大于 40 才切换，断链时立即重算。|对星间链路估计寿命，未单独建立地面接入和预留保护路径。|
| [14 Inter-shell Routing](https://github.com/NYCU-NetworkSystemLab/Inter-shell-Routing-with-Traffic-Engineering-for-Multi-shell-LEO-Satellite-Networks/tree/97817f66be1f618da269c6ab5a03af69a8ce8641) |按 1 + 5 × 当前利用率计算最小代价路径，每分配一条流更新一次。|实现单壳条件下的 TE 选路规则。原实验的跨层中继与多入口只在独立实验出现。|
| [15 ChronoRoute](https://github.com/aeehprrst/chronoroute/tree/8bd29e71ed127504ba94dbab0e2001dfb21984ae) |以上一条源路径为计划，首步按传播时间规划。按计划跳数均分截止时间，累加各跳传播与排队时延。缺边或超出中间节点截止时间后切换至禁止回访的空间贪心。|每个时隙作流级决策，不写入实际分组头。后续流量可能让最终统计的排队时延高于决策时的估值。|
| [16 SATNET-OSPF](https://github.com/Yusuaa/Predictive-Satellite-Routing/tree/7a037cfbedff615234043692d17e23a64783ac53) |在出距预测时刻前 0.5 秒提交切换，时间量化至前一个 10 秒更新点。主路径有效且不即将出距时保持，若没有备用路径则尽可能保留可用主路。|基于可见性预报，无法预知随机故障。省略协议栈、信令与收敛过程。|
| [17 Hierarchical Routing](https://github.com/MRMAN666/Routing_Simulator/tree/f18bd93a2a1eb23707a77f72c65cd157dca572d4) |按南北极与 16 个中低纬区域分区，分离不连通分量。区域间按最少跳数选路，按 0.6 × 归一化容量 + 0.4 × 空闲比例对通道加权抽样。区域内按传播时延选路。|当前利用率替代历史块数。统一场景中各链路相同的总容量会削弱第一项的区分度。|
| [18 LEOPath](https://github.com/Fundacio-i2CAT/LEOPath/tree/93efd17ac28246a73ce290e689e6b58039106d00) |DRA 按逻辑环面距离与编号逐跳严格递减，优先减少轨道面及轨道内槽位的距离和。|星间链路由公共可见图指定，不强制每颗卫星都具有理想网格的四个逻辑邻居。|
| [19 SkyLinkSimulator](https://github.com/wanjads/SkyLinkSimulator/tree/4ad8d69d5091d1b634dadfbdfcf07139eb3a7362) |为每个当前节点和目的节点维护 UCB 统计。先探索未尝试出口，再最小化平均成本减去探索奖励。以执行时预计的剩余路径耗时为样本，对未传输的比例使用 200 ms 的超时惩罚。|只探索能减少所需跳数的下一跳，用指定目的星替代任意下行站。未使用地面下行缓存。|

## 两个模型的来源和复算

04、05 使用各自独立复现实验训练得到的参数。两者都在浏览器中直接推理，未公开上游训练资产。这里将两个原实验的输入适配到公共网络，存在分布变化，结果仅适用于此演示。

- 04 取 `model_17.npz`。以剩余跳数及距离排序前四个可用邻居，缺位用本星状态填充并屏蔽动作。节点平均利用率乘 4 估算 CPU 积压秒数，传输队列时间转为秒。收集本星、一跳和二跳均值。每流按 400 Mb 示例任务形成输入，应急与普通流分别映射到两类任务。因同一状态的价值分支与平均优势会对所有动作增加同一常数，推理直接对合法动作的优势取最大值。
- 05 取 `net_0.npz`，对应原结构的零消息传递版本。将该时隙各节点的流出及流入需求由 Mbps 换算为 Gbps。对光链路使用独立复现中的距离容量公式生成特征与匹配分数，实际分配受统一带宽模型限制。编码器与解码器第一层均为仿射变换，预先合成一次以减少计算开销。每个时隙只做一次全图匹配，可能出现不可达目的地。
- 在本目录用 Node.js 24 运行 `node --test strategies.test.mjs`，覆盖数值前向、容量选择、换路、失效回退、探索及拓扑可用性。
- 如有原复现的两个项目包，将解压目录命名为 `04` 和 `05`，确保各自的 `results/` 包含上述文件。运行 `python3 export.py <两个目录共同的上级路径>`，需要 NumPy。这一步仅用于从原参数重建 `parameters.js`，不会在网页运行时执行。生成文件的注释含输入文件校验值。

## 归属

本目录以 JavaScript 独立实现选路逻辑，沿用平台的 [AGPL-3.0](../AGPL-3.0.txt) 许可。上表中项目链接指向各实验参考的原始提交，原仓库保留各自的许可条款。第 03 项的参考方法来自 Zijun Yang、Sheng Cen、Yifei Zhu 的 *How Resilient Are They? Robustness Analysis of LEO Satellite Routing*，上游采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
