# server/services/lan

局域网工作台后端领域服务，负责本机身份配置持久化、真实网卡枚举、UDP 设备发现广播、手动跨网段设备校验与本地联系人维护。

- `lanStore.ts`：SQLite 表迁移、配置读写校验、设备去重合并与本地备注保护。
- `lanNetwork.ts`：IPv4 网卡枚举、UDP 发现套接字与实时网络诊断。
