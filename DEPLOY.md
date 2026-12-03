# 青溪茶埠部署指南

以下命令从仓库根目录执行。本机运行后，可以用同一服务对外提供游戏、角色工作台和联机房间。

## 环境要求

- Node.js 22.12+

## 本机启动

在源码根目录执行：

```bash
node game/server.mjs --host 127.0.0.1 --port 4186
```

## Docker 部署（可选）

在源码根目录构建镜像并启动容器：

```bash
docker build -t qingxi-arena .
docker run -d --name qingxi-arena -p 127.0.0.1:4186:4186 qingxi-arena
```

## Nginx 反向代理

联机对局通过 SSE 按房间实时推送状态。将以下同域转发片段放入已有的 HTTPS `server` 段中：

```nginx
location / {
    proxy_pass http://127.0.0.1:4186;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 3600s;
}
```

## 健康检查与验收

执行健康检查：

```bash
curl -I http://127.0.0.1:4186/
```

打开浏览器验收首页 `/` 与 `/workshop/`。进入对局可测试实机操作：WASD 移动，点入锁定鼠标直接瞄准，左键普攻，Q/Shift/R 按住预览、松开释放，空格跳跃。

> [!NOTE]
> 房间数据保存在单服务进程内存中，服务重启后需重新创建房间。
