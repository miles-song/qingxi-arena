# 架构说明：从输入到画面的执行路径

本文面向项目维护者，以醉牛仔投掷酒瓶为例，说明青溪茶埠从浏览器输入采集、逻辑结算到 Three.js 画面绘制的完整数据流与时间分层。

## 数据流总览

```mermaid
flowchart LR
    Input["输入采集<br/>main.mjs / bindings.mjs"] --> Local["本机人机<br/>Web Worker"]
    Input --> Online["联机服务<br/>POST -> server.mjs"]
    Local --> Rules["共享规则层<br/>120Hz 固定步"]
    Online --> Rules
    Rules --> Vision["按视野过滤的状态<br/>联机最高 60Hz SSE"]
    Vision --> Render["Three.js 绘制<br/>rAF + 60Hz 动画时间线"]
```

## 输入与键位映射

客户端输入由 [main.mjs](../game/main.mjs) 统一采集，键位定义位于 [bindings.mjs](../game/bindings.mjs)：

- `WASD`：角色移动。
- 点击画面锁定鼠标：直接瞄准，视角落在角色肩后，小地图随视角旋转，上方始终对齐角色正前方。
- 鼠标左键：普通攻击。
- `Q` / `Shift` / `R`：按住预览技能落点或方向，松开释放。
- 空格：跳跃。

以扔酒瓶为例，输入层只记录当前的瞄准方向与松手时刻，不计算飞行轨迹、落点或伤害范围。这样本机与联机两端只需传递同一份操作意图。

## 两种运行位置

同一套对局逻辑可在两种位置运行，上层输入与下层渲染无需区分结果来源：

- **本机人机**：[local-session.mjs](../game/local-session.mjs) 启动后台 Web Worker（[local-worker.mjs](../game/local-worker.mjs)），在 Worker 内运行 [local-match.mjs](../game/local-match.mjs) 与机器人逻辑 [bots.mjs](../game/bots.mjs)。对局全程在本地完成，不需要远端网络往返；页面资源加载完毕后，断网仍可继续进行。五名机器人根据各自队伍视野决定推进或回防。
- **联机服务**：客户端通过 HTTP `POST` 将操作指令发送至 [server.mjs](../game/server.mjs)。服务端统一执行规则结算，再通过 SSE（Server-Sent Events）事件流向各客户端持续推送状态快照。

## 共享规则层与 120Hz 固定步

[rules.mjs](../game/rules.mjs)、[sim.mjs](../game/sim.mjs) 与 [world.mjs](../game/world.mjs) 组成共享规则层，由本机 Worker 和联机服务端共同调用。

规则层固定以 **120Hz** 步进。位移、碰撞、技能命中、地形变化与胜负结算都只认这一固定节拍，不依赖客户端帧率：

- **酒瓶与酒滩**：模拟层收到瞄准方向与松手时刻后，算出唯一落点。酒瓶落地后在地面生成持续 3 秒的酒滩实体，每 0.5 秒结算一次伤害（共 6 次）并对范围内目标施加减速。角色随后离开该区域时，酒滩仍留在原坐标继续生效。
- **场景与对局规则**：木棚受击后按四级破损演进，最终塌成可通行的废墟；常规时间打满五分钟且双方金库均存活时进入加时，两座金库每秒各扣 20 点耐久，若在同一个判定步同时归零则判平。

## 按视野过滤的状态快照

规则层产出世界状态后，在发往客户端前会按队伍视野过滤：

- 躲在草丛中且未被发现的敌方角色，不会出现在对手收到的状态快照与小地图数据中。
- 当视线未被障碍物遮挡，且对手走近、进入同一片草丛，或被四季豆的问路铃探出（铃声不穿透实墙）时，该角色位置才会写入快照。

联机模式下，服务端通过 SSE 推送状态快照的频率最高为 **60Hz**。

## 渲染层与三层时间节拍

客户端由 [scene.mjs](../game/scene.mjs) 与 [actors.mjs](../game/visuals/actors.mjs) 负责 Three.js 场景与角色绘制，角色动作与特效挂点标记读取自 [manifest.json](../effects/manifest.json)。

> [!IMPORTANT]
> 维护时需严格区分三条时间线，避免把逻辑判定写进渲染循环或动画回调：
> 1. **规则层（120Hz 固定步）**：决定唯一落点、碰撞、血量与胜负。
> 2. **资产动画（60Hz 时间线）**：驱动角色骨骼关键帧与 [manifest.json](../effects/manifest.json) 中定义的特效标记。
> 3. **渲染层（浏览器 rAF）**：按设备实际刷新率执行 Three.js 绘制与插值。

以酒瓶与角色动作为例，渲染层通过以下方式与规则层对齐：

- **挂点与脱手**：蓄力阶段，酒瓶绑定在角色手部骨骼上随动作移动；投掷动画抵达释放标记时读取手部世界坐标，瓶子脱离人物并飞向规则层给出的同一落点，落地后在该落点绘制酒滩，酒滩的半径也从该技能的规则参数读取。
- **步态与插值**：两次状态快照之间按时间补齐角色位移；跑步动画按实际移动距离推进以减少脚底打滑，边跑边攻时下肢继续按距离迈步，上肢叠加攻击动作。
- **视角过渡**：鼠标快速甩动跨过 ±180° 边界时，角度插值取更短的弧线，避免小幅度转向被画成接近一整圈的旋转。

## 核心文件索引

| 文件 | 职责 |
| :--- | :--- |
| [main.mjs](../game/main.mjs) | 采集键鼠输入与视角控制 |
| [bindings.mjs](../game/bindings.mjs) | 定义操作键位映射 |
| [local-session.mjs](../game/local-session.mjs) | 管理本机人机对局会话 |
| [local-worker.mjs](../game/local-worker.mjs) | 在 Web Worker 中承载本机规则循环 |
| [local-match.mjs](../game/local-match.mjs) | 组织本机人机对局流程 |
| [bots.mjs](../game/bots.mjs) | 按队伍视野驱动机器人推进与回防 |
| [server.mjs](../game/server.mjs) | 接收联机 `POST` 指令并通过 SSE 推送快照 |
| [rules.mjs](../game/rules.mjs) | 英雄技能、伤害与胜负规则定义 |
| [sim.mjs](../game/sim.mjs) | 120Hz 固定步模拟与状态更新 |
| [world.mjs](../game/world.mjs) | 场景碰撞、草丛视野与可破坏掩体状态 |
| [scene.mjs](../game/scene.mjs) | Three.js 场景、相机与画面更新 |
| [actors.mjs](../game/visuals/actors.mjs) | 角色骨骼动画、插值与特效表现 |
| [manifest.json](../effects/manifest.json) | 角色动画与特效触发标记配置 |
