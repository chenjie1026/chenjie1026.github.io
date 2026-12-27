# SPDX-License-Identifier: AGPL-3.0-only
"""Rebuild the public, read-only charts from the 19 reproduction directories.

Use Python 3.10+ and the standard library. Input directory must contain
01/study.json, 01/results/, ..., 19/study.json, 19/results/. Only allowlisted
fields are exported. No raw traces, credentials, checkpoints or host paths.
"""

import argparse
import csv
import json
import math
import re
import statistics
from collections import defaultdict
from pathlib import Path

FIELDS = [
    "title",
    "mode",
    "setup",
    "metric",
    "labels",
    "values",
    "insight",
    "limits",
    "number",
    "slug",
    "topic",
    "question",
    "sub",
    "explanation",
    "detail",
    "version",
    "source",
]


def check(ok, *context):
    if not ok:
        raise ValueError(context)


def rows(root, filename):
    with (root / "results" / f"{filename}.csv").open(newline="", encoding="utf-8-sig") as data:
        return list(csv.DictReader(data))


def charts(root, study):
    code = study["number"]
    labels = study["labels"]
    out = []

    def add(name, metric, values, note, lower=False, names=labels):
        check(len(names) == len(values) >= 2 and len(names) == len(set(names)), code, name)
        check(all(math.isfinite(v) and v >= 0 for v in values), code, name, values)
        if "%" in metric:
            check(max(values) <= 100 + 1e-9, code, name)
        if not out:
            # Retain the report's original floating-point precision only after
            # independently verifying every value from the simulation records.
            check(names == labels and metric == study["metric"], code, name)
            for value, expected in zip(values, study["values"], strict=True):
                check(math.isclose(value, expected, abs_tol=1e-9, rel_tol=1e-10), code, name, value, expected)
            values = study["values"]
        out.append(
            {"name": name, "metric": metric, "labels": names, "values": values, "note": note, "lower": lower}
        )

    def series(records, *, keys=labels, by="method"):
        """Each panel compares matched conditions, in the original label order."""

        def plot(name, metric, field, note, n, lower=False, *, factor=1, reduce=statistics.fmean, **condition):
            buckets = defaultdict(list)
            for row in records:
                if all(row[k] == v for k, v in condition.items()):
                    key = by(row) if callable(by) else row[by]
                    buckets[key].append(float(field(row) if callable(field) else row[field]))
            check(set(buckets) == set(keys), code, name, list(buckets))
            check(all(len(g) == n for g in buckets.values()), code, name, n)
            add(name, metric, [factor * reduce(buckets[k]) for k in keys], note, lower)

        return plot

    primary = study["metric"]
    if code == "01":
        plot = series(rows(root, "fifo"), keys=["Dijkstra", "Frozen", "Continual"], by="policy")
        plot(
            "高载交付",
            primary,
            "delivery_pct",
            "每网关每秒 80 块，4 个快照与 3 个种子等权。",
            12,
            blocks_per_gateway_s="80",
        )
        plot(
            "低载交付",
            "低负载交付率 (%)",
            "delivery_pct",
            "每网关每秒 20 块，共 12 次评估。",
            12,
            blocks_per_gateway_s="20",
        )
        for name, field in [("平均时延", "delay_ms"), ("P95 时延", "p95_ms"), ("排队时延", "wait_ms")]:
            plot(
                name,
                "高负载" + name + " (ms)",
                field,
                "仅统计送达块，取 12 次评估的相应指标均值。",
                12,
                True,
                blocks_per_gateway_s="80",
            )
    elif code in ("02", "10"):
        plot = series([r for r in rows(root, "episodes") if r["phase"] == "test"])
        low, high = ("0.8", "2.4") if code == "02" else ("0.3", "0.9")
        plot("综合交付", primary, "pdr_pct", "两档流量、3 个种子等权，窗口结束时在途的包未计入交付。", 6)
        for level, rate in [("低载", low), ("高载", high)]:
            desc = f"每毫秒 {rate} 包，取 3 个测试窗口的平均值。"
            plot(level + "交付", level + "交付率 (%)", "pdr_pct", desc, 3, rate_ppms=rate)
            plot(
                level + "尾部排队",
                level + "最慢四分之一的排队均值 (ms)",
                "tail25_queue_ms",
                desc + "每窗只对已交付包按排队时长排序。",
                3,
                True,
                rate_ppms=rate,
            )
        plot(
            "高载吞吐",
            "高负载吞吐量 (Mbps)",
            "throughput_Mbps",
            f"每毫秒 {high} 包，3 个窗口等权，按完整窗口时间计速率。",
            3,
            rate_ppms=high,
        )
    elif code == "03":
        records = rows(root, "probes")
        plot = series(records)
        for scenario, name in [("random", "随机"), ("high_lat", "高纬"), ("batch", "批量"), ("sun", "日照定向")]:
            plot(
                name + "断链",
                name + "断链失败率 (%)",
                lambda r: 1 - int(r["success"]),
                "每种策略共 576 条探针，断链条件配对，失败数除以探针总数。",
                576,
                True,
                factor=100,
                scenario=scenario,
            )
        for scenario, name in [("clear", "正常"), ("random", "随机断链")]:
            by_method = [
                [r for r in records if r["scenario"] == scenario and r["method"] == key and r["success"] == "1"]
                for key in labels
            ]
            add(
                name + "时延",
                name + "成功探针传播时延 (ms)",
                [statistics.fmean(float(r["latency_ms"]) for r in group) for group in by_method],
                "只对成功探针取均值。各组成功探针数依次为 " + "、".join(str(len(g)) for g in by_method) + "。",
                True,
            )
    elif code == "04":
        plot = series(rows(root, "evaluation"), keys=["source_SP", "destination_SP", "local", "graph_DDQN"])
        plot("综合时延", primary, "total_s", "每组 2,304 项配对任务，取任务总时延均值。", 2304, True)
        for delay in ("0.3", "1.0", "2.0"):
            plot(
                f"背景 {delay} s",
                "端到端任务时延 (s)",
                "total_s",
                f"背景排队参数固定为 {delay} 秒。两个训练种子、8 个测试拓扑，共 768 项任务。",
                768,
                True,
                background_s=delay,
            )
    elif code == "05":
        plot = series(rows(root, "snapshots"), keys=["capacity", "subgradient", "upstream_style", "attention"])
        plot("综合流量", primary, "delivered_Gbps", "8 个留出测试快照、3 档合成负载等权。", 24)
        for demand in ("9.0", "18.0", "36.0"):
            plot(
                f"{int(float(demand))} Gbps",
                "平均承载流量 (Gbps)",
                "delivered_Gbps",
                f"总需求 {demand} Gbps，8 个测试快照等权。",
                8,
                demand_Gbps=demand,
            )
        plot(
            "重载满足率",
            "重载需求满足率 (%)",
            "service_pct",
            "总需求 36 Gbps，取 8 个快照满足率均值。",
            8,
            demand_Gbps="36.0",
        )
    elif code == "06":
        plot = series(rows(root, "snapshots"), by=lambda r: "K=" + r["k"])
        plot("原始吞吐", primary, "throughput_Gbps", "原始需求，取 0、5、10 分钟的吞吐量均值。", 3, load="1.0")
        for ratio, name in [("0.25", "四分之一"), ("2.0", "双倍")]:
            plot(
                name + "吞吐",
                name + "需求下的吞吐量 (Gbps)",
                "throughput_Gbps",
                "每对城市允许 K 条候选路径，3 个快照等权。",
                3,
                load=ratio,
            )
        for ratio, name in [("1.0", "原始"), ("2.0", "双倍")]:
            plot(
                name + "满足率",
                name + "需求满足率 (%)",
                "served_pct",
                "每个快照以承载量除以总需求，再对 3 个快照取均值。",
                3,
                load=ratio,
            )
        plot(
            "获服务城市对",
            "获得正速率的城市对数 (对)",
            "flows_receiving_service",
            "原始需求下 28 对双向城市流，3 个快照等权。最优分配可不唯一。",
            3,
            load="1.0",
        )
    elif code == "07":
        plot = series(
            rows(root, "snapshots"),
            by=lambda r: (r["routing"], r["priority"]),
            keys=[(r, p) for p in ("incumbent", "emergency") for r in ("hot_potato", "max_flow")],
        )
        plot("综合应急", primary, "emergency_fulfillment_pct", "每组 30 个场景等权，应急需求固定为 100 Gbps。", 30)
        for state, name in [("0", "正常"), ("1", "断站")]:
            note = ("苏瓦网关正常。" if state == "0" else "苏瓦网关离线。") + "5 个时刻、3 档常规需求等权。"
            plot(name + "应急", "应急需求满足率 (%)", "emergency_fulfillment_pct", note, 15, suva_outage=state)
            plot(name + "常规", "常规业务吞吐量 (Gbps)", "incumbent_Gbps", note, 15, suva_outage=state)
    elif code == "08":
        plot = series(rows(root, "scan"), keys=["Dijkstra", "ECMP", "Vanilla", "CA", "Psi"])
        for state, name in [("1", "热点"), ("0", "均匀")]:
            note = f"{name}流量，负载 1.4，5 个种子等权。"
            plot(
                name + " QoS",
                "重载" + name + " QoS 满足率 (%)",
                "qos",
                note + "失败流也计入分母。",
                5,
                factor=100,
                hotspot=state,
                load="1.4",
            )
            plot(
                name + "时延",
                name + "成功流平均时延 (ms)",
                "mean_ms",
                note + "只统计成功流。",
                5,
                True,
                hotspot=state,
                load="1.4",
            )
            plot(
                name + "可达",
                name + "路径成功率 (%)",
                "reached",
                note + "找到路径不一定满足 QoS。",
                5,
                factor=100,
                hotspot=state,
                load="1.4",
            )
        plot(
            "热点 P95",
            "重载热点 P95 时延 (ms)",
            "p95_ms",
            "只统计重载热点下的成功流，报告 5 个种子的 P95 均值。",
            5,
            True,
            hotspot="1",
            load="1.4",
        )
    elif code == "09":
        keys = [
            "graphpr_adapted",
            "fdr_marl_adapted",
            "dqn_ir_fixed_link",
            "proposed_gat_lstm_packet",
            "proposed_dqn_packet",
            "proposed_lstm_dqn_packet",
            "proposed_gat_dqn_packet",
        ]
        plot = series(rows(root, "fresh_packet_audit"), keys=keys)
        plot("短训吞吐", primary, "throughput_mbps", "负载 2.4 Mbps，3 个测试种子等权。各图仅含本轮短训练。", 3)
        plot(
            "送达时延",
            "已交付包平均时延 (ms)",
            "end_to_end_delay_ms",
            "3 个窗口等权，仅含已送达包，需结合窗末在途包数解读。",
            3,
            True,
        )
        plot("队列长度", "平均队列长度 (包)", "average_queue_packets", "3 个窗口的队列均值等权。", 3, True)
        plot(
            "窗内交付",
            "窗口内交付率 (%)",
            lambda r: int(r["delivered_packets"]) / int(r["generated"]),
            "各窗交付包数除以生成包数，再对 3 个窗口取均值。",
            3,
            factor=100,
        )
        plot(
            "窗末在途",
            "窗口末平均在途包数 (包)",
            "in_flight_at_horizon",
            "固定观察时间，3 个窗口等权。未完成的包与丢弃包分别统计。",
            3,
            True,
        )
    elif code == "11":
        records = [r for f in ("episodes", "sampled_episodes", "grouped_episodes") for r in rows(root, f)]
        check(all(float(r["time_seconds"]) == 24 for r in records), code)
        plot = series(records, keys=labels[:3] + ["Hetero-MAPPO", "Hetero-MAPPO sampled", "Hetero-MAPPO grouped"])
        plot("交付量", primary, "delivered_Mbit", "每窗 24 秒，对 4 个配对窗口取均值。", 4)
        plot(
            "完成流",
            "完成流总数 (条)",
            "completions",
            "每种方法在 4 个窗口合计收到 17 条流，统计完成条数。",
            4,
            reduce=sum,
        )
        plot(
            "切换",
            "切换总数 (次)",
            "switches",
            "4 个窗口合计。未建链也可能导致零切换，需结合交付量查看。",
            4,
            True,
            reduce=sum,
        )
        plot(
            "建链启动",
            "指向捕获跟踪启动总数 (次)",
            "pat_starts",
            "4 个窗口的启动次数之和。结合完成流总数判断开销。",
            4,
            True,
            reduce=sum,
        )
        plot(
            "等待",
            "累计等待量 (流·秒)",
            "waiting_flow_seconds",
            "4 个窗口中等待流数对时间积分后相加。",
            4,
            True,
            reduce=sum,
        )
    elif code == "12":
        plot = series(rows(root, "routing"), keys=["Dijkstra", "DQN", "DQN+progress"])
        plot(
            "网格到达",
            primary,
            "success",
            "各法在相同的 100 个网格测试快照上评估。",
            100,
            factor=100,
            topology="grid",
        )
        plot(
            "极轨到达",
            "理想极轨拓扑到达率 (%)",
            "success",
            "6 面 × 10 星，100 个测试快照。几何模型未筛除地球遮挡。",
            100,
            factor=100,
            topology="orbital",
        )
        for name, file, methods, series_keys, field, metric, note, n, lower in [
            (
                "资源分配",
                "resource",
                ["学习策略", "需求贪心"],
                ["bandit", "greedy"],
                "Mbps",
                "逐星服务量之和 (Mbps)",
                "200 轮冻结评估的均值。不同星可能重复服务同一需求。",
                200,
                False,
            ),
            (
                "功率",
                "resource",
                ["学习策略", "需求贪心"],
                ["bandit", "greedy"],
                "W",
                "平均总功率 (W)",
                "200 轮冻结评估，模型按每 Mbps 为 5 W 计功率。",
                200,
                True,
            ),
            (
                "卸载时延",
                "offload",
                ["独立 Q 表", "共享 Q 表"],
                ["local", "central"],
                "delay",
                "每轮处理时延总和 (模型单位)",
                "20 轮配对冻结评估，各轮 50 步。任务到达上限为每步 1 个。",
                20,
                True,
            ),
            (
                "卸载能耗",
                "offload",
                ["独立 Q 表", "共享 Q 表"],
                ["local", "central"],
                "energy",
                "每轮能耗总和 (模型单位)",
                "20 轮配对冻结评估，未模拟队列积压。",
                20,
                True,
            ),
        ]:
            records = [r for r in rows(root, file) if r["phase"] == "test"]
            check(len(records) == n, code, name)
            values = [statistics.fmean(float(r[k + "_" + field]) for r in records) for k in series_keys]
            add(name, metric, values, note, lower, methods)
    elif code == "13":
        plot = series(rows(root, "runs"))
        note = "1.5 倍负载、不限接入，两个轨道壳各 3 个窗口等权。"
        plot("重载交付", primary, "delivered", note, 6, factor=100, load="1.5", access="free")
        plot(
            "轻载交付",
            "轻载交付率 (%)",
            "delivered",
            "0.7 倍负载、不限接入，两个轨道壳各 3 个窗口等权。",
            6,
            factor=100,
            load="0.7",
            access="free",
        )
        plot(
            "受限交付",
            "限制接入后的重载交付率 (%)",
            "delivered",
            "1.5 倍负载，单星接入容量为一条星间链路的 5%，6 个窗口等权。",
            6,
            factor=100,
            load="1.5",
            access="0.05",
        )
        plot("往返时延", "重载平均 RTT (ms)", "rtt_mean", note, 6, True, load="1.5", access="free")
        plot(
            "换路频率",
            "重载换路频率 (次/流/小时)",
            "chg_per_flow_h",
            note + "每个窗口仅 180 秒，频率按小时外推。",
            6,
            True,
            load="1.5",
            access="free",
        )
        plot("拥塞损失", "重载拥塞损失率 (%)", "loss_cong", note, 6, True, factor=100, load="1.5", access="free")
    elif code == "14":
        plot = series(rows(root, "runs"))
        note = "每流 4 Gbps，4 个时刻与 3 组流量矩阵等权。"
        plot("重载吞吐", primary, "throughput_gbps", note, 12, load="4")
        plot("轻载吞吐", "轻载交付吞吐量 (Gbps)", "throughput_gbps", "每流 1 Gbps，12 组结果等权。", 12, load="1")
        plot("重载满足率", "重载需求满足率 (%)", "service_pct", note, 12, load="4")
        plot("重载跳数", "重载平均跳数 (跳)", "mean_hops", note, 12, True, load="4")
        plot(
            "峰值负载",
            "最大需求容量比 (倍)",
            "max_demand_ratio",
            note + "先取每次实验中的最高负载比，再平均。",
            12,
            True,
            load="4",
        )
    elif code == "15":
        plot = series(rows(root, "runs"))
        for fault, name, prefix in [
            ("link_down", "断链", "链路中断 1 秒。"),
            ("slow_processing", "变慢", "额外处理延迟 30 ms。"),
            ("clear", "正常", "不注入故障。"),
        ]:
            plot(
                name + "交付",
                name + "工况交付率 (%)",
                "delivery_pct",
                prefix + "每种策略 3 次运行、每次发送 300 包，两条流合并统计。",
                3,
                fault=fault,
            )
            plot(
                name + " P95",
                name + "工况 P95 时延 (ms)",
                "p95_ms",
                prefix + "只统计成功包，取 3 次运行的 P95 均值。",
                3,
                True,
                fault=fault,
            )
    elif code == "16":
        records = rows(root, "passes")
        check(all(math.isclose(float(r["loss_pct"]), int(r["lost"]) / 50) for r in records), code)
        plot = series(records, by=lambda r: r["method"] if r["method"] != "RFP" else "RFP " + r["error_s"] + "s")
        note = "对 12 次出距事件等权。RFP 后的时间为预测时刻减实际时刻。"
        plot("丢包率", primary, "loss_pct", note + "每次观察 5,000 包。", 12, True)
        plot(
            "中断时长",
            "平均失联时长 (s)",
            lambda r: max(0, float(r["switch_relative_s"])),
            note + "提前切换按零中断计。",
            12,
            True,
        )
        plot(
            "提前切换",
            "提前占用备用路径时长 (s)",
            lambda r: max(0, -float(r["switch_relative_s"])),
            note + "只计实际断开前已切入备用路径的时间，需同时对照丢包率。",
            12,
            True,
        )
    elif code == "17":
        plot = series(rows(root, "runs"), by=lambda r: r["method"] + "-" + r["duplex"])
        note = "按双工方式分组，4 个快照与 3 个种子等权。full 全双工，half 半双工。"
        plot("按时送达", primary, "within_2s_pct", note + "每次 384 块。", 12)
        plot("平均时延", "平均时延 (ms)", "mean_ms", note, 12, True)
        plot("尾部时延", "P95 时延 (ms)", "p95_ms", note + "先计算各次 P95 再平均。", 12, True)
        plot("平均跳数", "平均跳数 (跳)", "mean_hops", note, 12, True)
        plot(
            "边界负载",
            "最忙边界链路平均负载 (块)",
            "peak_boundary_blocks",
            note + "每次先取最繁忙的边界链路。",
            12,
            True,
        )
    elif code == "18":
        records = []
        for top in ["grid", "brick_a", "ring"]:
            for method, folder in zip(
                labels,
                ["shortest_path_link_state", "dra_routing", "topological_routing", "explicit_path_routing"],
                strict=True,
            ):
                for row in rows(root, f"{top}_{folder}/timestep_metrics"):
                    check(int(float(row["delivery_total_pairs"])) == 30, code)
                    records.append(dict(row, method=method, isl=top))
        plot = series(records)
        note = "每个快照统计 30 对有向站点，6 个快照等权。"
        plot(
            "距离伸长",
            primary,
            "stretch_dist_mean",
            note + "只计成功路径，1 表示等于最短距离。",
            6,
            True,
            isl="grid",
        )
        for top, name in [("grid", "网格"), ("brick_a", "砖墙"), ("ring", "同轨环")]:
            plot(
                name + "可达",
                name + "拓扑可达率 (%)",
                "delivery_delivered",
                note + "物理断连和转发失败均算未送达。",
                6,
                factor=100 / 30,
                isl=top,
            )
        plot(
            "转发表",
            "网格平均已安装条目数 (条/星)",
            "fstate_installed_mean",
            note + "条目数未包含辅助状态的内存。",
            6,
            True,
            isl="grid",
        )
    elif code == "19":
        plot = series(rows(root, "steps"))
        for load, name in [("2", "双倍"), ("1", "原始")]:
            note = f"{name}流量，两个种子各 15 步，等权平均。"
            plot(name + "吞吐", name + "流量下的平均吞吐量 (Gbps)", "throughput_gbps", note, 30, growth=load)
            plot(name + "丢弃", name + "流量下的丢弃率 (%)", "drop_pct", note, 30, True, growth=load)
            plot(
                name + "时延",
                name + "流量下的时延 (ms)",
                "delay_ms",
                note + "仅统计已交付业务。",
                30,
                True,
                growth=load,
            )
    check(3 <= len(out) <= 7 and len({c["name"] for c in out}) == len(out), code)
    return out


def build(root):
    studies = []
    for num in range(1, 20):
        directory = root / f"{num:02d}"
        raw = json.loads((directory / "study.json").read_text(encoding="utf-8"))
        study = {k: raw[k] for k in FIELDS}
        check(study["number"] == directory.name, directory.name)
        check(
            re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+/tree/[0-9a-f]{40}", study["source"])
            and study["source"].endswith("/" + study["version"]),
            directory.name,
        )
        study["charts"] = charts(directory, study)
        studies.append(study)
    check(sum(len(s["values"]) for s in studies) == 97, "expected 97 primary readings")
    return studies


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--check", action="store_true", help="compare without rewriting")
    args = parser.parse_args()
    result = build(args.work)
    output = Path(__file__).with_name("data.js")
    serialized = json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2)
    check(not re.search(r"(/workspace/|/home/|\.private/|localhost|[<>])", serialized), "unexpected text")
    content = (
        "// Generated by build.py. Public simulation summaries only.\nexport const studies = " + serialized + "\n"
    )
    if args.check:
        check(output.read_text(encoding="utf-8") == content, "data.js has changed")
    else:
        output.write_text(content, encoding="utf-8")
    all_charts = [chart for s in result for chart in s["charts"]]
    print(len(result), "projects,", len(all_charts), "charts,", sum(len(c["values"]) for c in all_charts), "values")
