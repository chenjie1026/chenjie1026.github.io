// SPDX-License-Identifier: AGPL-3.0-only
import { shortest } from './paths.js'
import { computeRoute, optical } from './models.js'
import { local, craft, emergency, stable, chrono, predictive, hierarchical, ucb } from './policies.js'

export const descriptions = {
  '03': '分布式路由优先转向更靠近目的星的邻星，受阻后按轨道网格转发。固定星对替代城市入口与出口，使用共同断链场景。',
  '04': '用复现训练的双分支 DDQN 在四个邻星和本地处理之间选动作。CPU 负载由链路利用率估算，统一指标仅统计网络传输。',
  '05': '复现训练的价格网络给光链路打分，双向定价后贪心匹配四个方向端口，再按价格选路。使用公共可见图和带宽分配，省略窄指向限幅及多流线性规划。',
  '06': '按总传播距离生成最多 4 条简单路径，选择能承载本流最多需求的路径。统一场景逐流选取一条路径，未做全局线性规划分流。',
  '07': '先分配应急流，再分配普通流。按剩余容量求最大可承载速率，再选满足该速率的最少跳路径。使用单路径逐流分配，省略区域网关建模。',
  13: '以剩余寿命和预测利用率定价，累计节约超过换路代价才切换。寿命作用于星间链路，未另设地面接入或预留备份路径。',
  14: '按原流量工程公式 1 + 5 × 利用率逐流更新链路代价。公共星座为单壳，只比较负载感知选路，未加入跨层地面中继。',
  15: '沿用上一时隙的源路由，按跳数分配累计时限。断链或逾期后按空间距离贪婪回退并避免回访。按流模拟，未编码逐包报头。',
  16: '预测出距前 0.5 秒切换，在 10 秒时隙中提前屏蔽即将失效的链路。无替代路时保留可用主路，省略 OSPF 报文与收敛事件。',
  17: '划分 18 个地理区域，先确定区域序列，再依容量与余量加权抽选边界通道。区域内最小时延转发，用当前利用率替代累计块数。',
  18: 'DRA 按轨道面和槽位形成的环形网格逐跳转发，距离相同则按编号消除环路。使用共同可见图，逻辑局部极小点可能导致失败。',
  19: '用 UCB 在线学习各出口的排队与传输成本，未交付部分按 200 ms 计罚。以固定星对代替任意地面出口，探索仅限能缩短剩余跳数的邻星。',
}
const algorithms = {
  '03': (ctx) => local(ctx, true),
  '04': computeRoute,
  '05': optical,
  '06': craft,
  '07': emergency,
  13: stable,
  14: (ctx) => shortest(ctx.adj, ctx.src, ctx.dst, (e) => 1 + 5 * e.util),
  15: chrono,
  16: predictive,
  17: hierarchical,
  18: (ctx) => local(ctx, false),
  19: ucb,
}

export function solve(id, ctx) {
  if (!Object.hasOwn(algorithms, id)) throw Error('未知路由算法 ' + id)
  if (ctx.src === ctx.dst) return [ctx.src]
  return algorithms[id](ctx)
}
