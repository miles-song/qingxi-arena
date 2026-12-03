# 青溪茶埠 · Qingxi Arena

浏览器第三人称 3v3 对战游戏。两队各守一座金库，先摧毁对方金库即获胜。

[在线试玩](https://yuddhajaya.one/) · [角色工作台](https://yuddhajaya.one/workshop/) · [10 秒实机视频](https://yuddhajaya.one/presentation/gameplay.mp4)

![从空中俯瞰茶街，两座金库分列地图两端](docs/media/arena.gif)

## 上手与操作

单人开局由五名机器人补位。和朋友联机时，用房间码加入同一局。进入茶街后，正前方的小地图会随镜头转动。常规时间五分钟，双方金库都还在就进入加时。

- **移动与跳跃**：`WASD` 移动，`空格` 跳跃
- **瞄准与普攻**：点击画面锁定鼠标直接瞄准，鼠标左键普攻
- **技能释放**：`Q` / `Shift` / `R` 按住预览范围，松开释放

## 角色与地图机制

| 埼玉 · 战士 | 杰诺斯 · 射手 |
| --- | --- |
| ![埼玉沿街向前冲撞](docs/media/charge.gif) | ![杰诺斯双掌靠近发射焚烧炮，光束在墙前截断](docs/media/palm-cannon.gif) |
| 架起双臂抵挡正面伤害，靠近后沿选定方向冲撞。 | 掌炮在 0.4 秒内连发五次。双掌靠近时释放直线焚烧炮，石墙会截住光束。 |

| 醉牛仔 · 法师 | 四季豆 · 辅助 |
| --- | --- |
| ![酒瓶落地形成紫色酒滩](docs/media/wine-pool.gif) | ![四季豆展开绿色治疗场](docs/media/bean-garden.gif) |
| 酒瓶落地后留下三秒酒滩，每半秒结算一次伤害，适合封住狭窄路口。 | 问路铃探草，回春豆救急。受伤的队友留在豆架范围内可持续回血。 |

- **草丛隐蔽**：未暴露时角色会从远处对手画面和小地图消失，对手走近、进入同片草或被问路铃扫到后显形。
- **可破坏木掩体**：街口木棚经四级破损后坍塌为可通行废墟，改变攻防路线。

## 本地运行

安装 Node.js 22.12 或更高版本后，在终端运行以下命令。

```bash
git clone https://github.com/miles-song/qingxi-arena-game.git
cd qingxi-arena-game
node game/server.mjs --host 127.0.0.1 --port 4186
```

启动后在浏览器打开 `http://127.0.0.1:4186/`。

仓库自带可运行的浏览器构建。

## 延伸文档

- [开发指南](docs/development.md)：本地开发与调试说明
- [架构说明](docs/architecture.md)：输入、规则模拟与渲染分层
- [部署说明](DEPLOY.md)：服务端运行与发布方式
- [资源说明](ASSETS.md)：模型、动画与媒体资源清单
- [代码许可与美术、音效来源](docs/asset-credits.md)
