# 替换表中心 · 部署文档（内网 Docker）

替换表中心 = 内网 Linux x86 服务器上的常驻服务：网页多人维护**权威替换表**，桌面版通过 API 同步。镜像离线交付，全程不需要内网访问互联网。

## 一、在外网构建机上打镜像

```bash
cd template-replacer        # 仓库根目录（构建上下文必须包含 app/ 与 server/）
docker build -f server/Dockerfile -t template-center:1.2.1 .
docker save -o template-center-1.2.1.tar template-center:1.2.1
```

`docker build` 需要联网拉取 `node:22-alpine` 基础镜像与 npm 依赖；产物 tar 已包含全部内容，内网不再需要外网。仓库根的 `.dockerignore` 已裁剪上下文，真实业务文件（模板/成品/替换表数据）不会进入镜像。

## 二、拷入内网并启动

把 `template-center-1.0.0.tar` 与 `docker-compose.yml` 拷到服务器（U 盘/摆渡），然后：

```bash
docker load -i template-center-1.0.0.tar
# docker-compose.yml 中的 image 名需与 load 的一致：template-center:1.0.0
mkdir -p data
docker compose up -d
```

验证：

```bash
curl http://localhost:8787/api/version   # {"version":"1.0.0"}
curl http://localhost:8787/api/store     # 权威表 JSON
```

局域网内任意浏览器访问 `http://<服务器IP>:8787`。

其他应用获取替换信息（对外集成 API，如 `GET /api/table` 返回扁平键值表）：见 [API.md](API.md)。

## 三、数据与备份

- 权威表持久化在宿主机 `./data/store.json`（compose 已挂载 volume），**容器删除/升级不丢数据**
- 每次写入前自动滚动备份 `store.json.bak.1` ~ `.bak.5`
- 网页「下载备份」按钮可随时导出全量 zip；恢复 = 停容器 → 解压覆盖 `data/` → 起容器
- 升级版本：`docker load` 新镜像 tar → 改 compose 中 image 版本号 → `docker compose up -d`

## 四、管理员口令（推荐设置）

在 `docker-compose.yml` 中设置环境变量即可启用管理机制：

```yaml
    environment:
      - ADMIN_PASS=你的管理口令
```

启用后：**读操作开放**（查看 / 搜索 / 导出 xlsx・CSV / 下载备份）；**写操作需口令**（网页上的增删改、导入、profile 管理，以及桌面版「推送到服务器」——桌面版在「管理口令」框填入同一口令）。口令输入一次后本浏览器 / 桌面版会记住。

不设置 `ADMIN_PASS` 时为无鉴权模式（读写全部开放），仅建议完全信任的内网使用。修改口令 = 改 env → `docker compose up -d`。

## 五、桌面版接入

## 四、桌面版接入

桌面版（模板替换工具 ≥1.6.0）设置页填入 `http://<服务器IP>:8787`，即可：

- **从服务器拉取**：权威表覆盖本地替换表（动作前确认）
- **推送到服务器**：本地替换表覆盖权威表（动作前确认）

冲突策略：最后写入胜（LWW）。多人同时改动时，后保存者生效。

## 六、常见问题

- **端口被占用**：改 compose 里 `"8787:8787"` 左侧的宿主机端口，桌面版地址填新端口
- **权限**：data/ 目录属主需与容器内用户一致（默认 root），出现只读报错时 `chown` 或 `chmod` 该目录
- **安全**：本服务无鉴权，仅限内网使用，切勿映射到外网
