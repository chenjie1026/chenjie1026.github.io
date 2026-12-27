// SPDX-License-Identifier: AGPL-3.0-only
export const labLayout = `
<div class="labHeading row">
 <div><h1>路由对比实验</h1><p class="caption">网页适配版共用同一星座、流量和断链序列。各项目原始数据见<a href="#results/13">复现结果 ↗</a></p></div>
 <div class="labLinks"><button id="rulesBtn">仿真口径</button><button class="outline" id="exportRun" disabled>导出 CSV ↓</button></div>
</div>
<div class="labGrid">
 <div id="controlsLab" class="card">
  <div class="row"><h2>实验设置</h2><button id="resetLab" class="textLink">恢复默认</button></div>
  <form id="runForm">
   <label>星座场景<select id="networkPick"></select></label>
   <div class="dual">
    <label>起点<select id="originPick"></select></label>
    <label>终点<select id="destPick"></select></label>
   </div>
   <label><span class="row">业务负载<output id="loadValue"></output></span><input aria-label="业务负载百分比" type="range" id="load" min="30" max="220" step="10"></label>
   <label><span class="row">断链概率<output id="failureValue"></output></span><input aria-label="平均断链概率" type="range" id="failure" min="0" max="50" step="1"></label>
   <div class="dual">
    <label>业务流数<select id="flowCount"><option>1</option><option>12</option><option>24</option><option>36</option></select></label>
    <label>仿真时长<select id="duration"><option value="12">120 秒</option><option value="24">240 秒</option><option value="36">360 秒</option><option value="48">480 秒</option></select></label>
    <label>时限 (ms)<input id="deadline" type="number" min="10" max="300" step="1" required></label>
    <label>随机种子<input id="seed" type="number" min="0" max="999999" step="1" required></label>
   </div>
   <label class="row startLab">起始秒数<input type="number" id="startLab" min="0" max="7200" step="any" required></label>
   <div class="row algHead"><h2>对比算法 <span id="pickedCount"></span></h2><div><button class="textLink" type="button" id="allNow">全部 19 项</button><button class="textLink" type="button" id="choose">选择算法 ＋</button></div></div>
   <div id="chosen"></div>
   <button class="primary" id="runBtn" type="submit">运行仿真</button>
   <div role="status" id="statusLab"></div>
  </form>
 </div>
 <div id="visuals">
   <div class="card" id="introLab" role="status">正在生成相同负载下的对照组…</div>
   <div id="plots" hidden>
    <div class="card summary">
      <div class="row"><h2>全网指标对比</h2><select id="metric" aria-label="对比指标"></select></div>
      <p class="caption" id="summaryConfig"></p>
      <div class="plotSplit">
       <div><div class="row chartHead"><h3 id="metricTitle"></h3><small id="barHelp">点选算法查看详情</small></div><div id="labBars"></div></div>
       <div class="traceArea">
         <div class="row chartHead"><h3>逐时隙变化</h3><small id="tickLabel"></small></div>
         <div id="trace"></div>
         <input id="slot" type="range" min="0" step="1" aria-label="查看仿真时隙">
         <div id="traceLegend"></div>
       </div>
      </div>
      <p class="finding" id="comparison"></p>
    </div>
    <div class="card replayCard">
      <div class="row"><h2>单流路径回放</h2><div class="replayActions"><select id="replayMethod" aria-label="回放算法"></select><button class="textLink" id="replayGlobe">地球上查看 →</button></div></div>
      <div id="focusRow"></div>
      <div class="row"><button id="prevStep" aria-label="上一时隙">‹</button><input id="replaySlider" aria-label="回放时间" type="range" min="0" step="1"><button id="nextStep" aria-label="下一时隙">›</button><span id="timeLabel"></span></div>
      <p class="caption" id="focusStats"></p>
    </div>
    <section class="card score">
     <div class="row"><h2>全网结果明细</h2><small>点击列名排序</small></div>
     <div class="scoresWrap"><table><thead id="scoreHead"></thead><tbody id="scoreBody"></tbody></table></div>
     <p class="caption">时延和跳数按已交付流量加权。无交付时，这两项显示为横线。</p>
    </section>
    <section class="card aboutModel">
     <div class="row"><h2 id="methodName"></h2><a class="textLink" id="paperLink">查看原实验 ↗</a></div>
     <p id="methodText"></p>
    </section>
   </div>
 </div>
</div>
<dialog id="chooseDialog">
 <div class="row"><h2>选择对比算法</h2><button data-dismiss aria-label="取消">✕</button></div>
 <p class="caption">Dijkstra 固定为基线。选择项目对应的网页策略，点击「应用并仿真」重新计算。</p>
 <div class="pickSets"><button data-set="all">全部 19 项</button><button data-set="learn">学习路由</button><button data-set="stable">故障与稳定性</button><button data-set="traffic">流量与均衡</button><button data-set="empty">清空</button></div>
 <div id="choices"></div>
 <div class="row pickFoot"><small id="selectionCount"></small><button class="primary" id="applyChoice">应用并仿真 →</button></div>
</dialog>
<dialog id="labNotes">
 <div class="row"><h2>统一仿真如何比较</h2><button data-dismiss aria-label="关闭">✕</button></div>
 <h3>配对实验</h3><p>每 10 秒更新星座和背景流量。相同设置与种子固定源宿、流量与随机断链。第一条流使用指定的起终点，其他流中约四分之一共用该起点。负载同时调节流量和背景占用。每条链路的断链概率围绕设定值在 0.35 至 1.65 倍间变化，两方向一同断开。</p>
 <h3>传输与排队</h3><p>每个方向的容量为 100 Mbps，每个时隙按流序号依次预留一条路径的剩余带宽。CosmoSim 先处理优先业务。第 1、5、9 … 条流为优先业务。超出瓶颈容量的需求计为未交付，当期结束清空预留。链路时延为光速传播时间加排队近似值，后者取 1.5u/(1−u) 毫秒，上限 80 毫秒，u 为本时隙分配后的利用率。</p>
 <h3>统计方法</h3><p>交付率是交付量占需求量的比例。按时率以所有需求为分母，优先交付率只统计优先业务。P95 指按交付字节加权的第 95 百分位时延。换路次数只计算相邻两步都有路径且节点序列变化的情况。单流回放展示第一条流，同步曲线展示全网指标。</p>
 <h3>适用范围</h3><p>网页策略抽取各项目代表性机制，统一在单壳、流级场景运行。7 项学习策略使用在合成星座上重新训练的小型网络，以防环约束限制动作。04 和 05 采用独立复现时训练的参数。网页不运行原项目的完整训练或协议栈。轨道视图的即时试算只处理一条流，无随机断链，不保留跨时隙学习状态。项目原始结果、实验边界和代码版本单独列在「复现结果」。</p>
</dialog>`
