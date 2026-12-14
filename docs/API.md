# 接口

所有接口都在 `/api/` 下，请求和返回都是 JSON。

两个请求头用来识别身份：

- `x-visitor`：访客编号，8–32 位小写字母和数字，由网页随机生成并存在浏览器里。答题、挂装饰都按它计算次数。
- `x-owner-key`：主人密钥，建树时返回。带上它才能取下装饰、查看题目答案和朋友的答题记录。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/trees` | 建树。参数 `owner`（≤12 字）、`tpl`、`colors`（4 个颜色）、`quota`（1 / 3 / 5）、`qs`（10–20 道题，每题 `{q, opts, ans}`）。返回 `{id, key}`。 |
| `GET` | `/api/trees/:id` | 树的公开信息、全部装饰、当前访客已用次数、`resume`（没挂完的那一轮的进度）。只有主人密钥正确时 `myqs` 才带题目和答案。 |
| `POST` | `/api/trees/:id/rounds` | 开始一轮（检查次数），返回 `{rid, total, q}`。次数用完返回 `{error: "quota"}`。 |
| `POST` | `/api/rounds/:rid/answer` | 提交一题：`{n, pick}`，`pick` 是 0 或 1。返回对错、正确选项的位置、当前答对数和下一题。重复提交同一题不重复计分。 |
| `POST` | `/api/rounds/:rid/place` | 答完后挂一件装饰。位置四选一：`slot`（模板位置或夜空星星）、`top: true`（树顶署名，要 10 题全对）、`layer + x + y`（自带装饰）、`ground: true`（树下）。服务器按答对题数检查层数。位置被抢先时返回 `{ok: false, why: "taken"}`。 |
| `DELETE` | `/api/trees/:id/ornaments/:oid` | 主人取下装饰。 |
| `GET` | `/api/trees/:id/ornaments/:oid/answers` | 主人查看这件装饰背后那一轮的答题记录。 |

## 答对题数与层数

一轮 10 题。`UNLOCK_AT = [2,3,4,6,8,9,10]`：

| 答对 | 能挂到 |
| --- | --- |
| 0–1 | 树下雪地 |
| 2 | 第 1 层 |
| 3 | 第 2 层 |
| 4–5 | 第 3 层 |
| 6–7 | 第 4 层 |
| 8 | 第 5 层 |
| 9 | 夜空里的小星星 |
| 10 | 树顶大星星署名 |

## 数据库

表在第一次访问接口时自动创建：

- `trees`：树、题目（含答案）、主人密钥。
- `rounds`：每一轮答题的出题计划和进度。
- `ornaments`：装饰、名字、留言、答对题数（`sc`）、来自哪一轮（`rid`）。同一棵树的同一个位置有唯一约束，两人同时抢时只有一人成功。

## 找回主人身份

主人密钥只存在种树的那个浏览器里。树页面上的「管理链接」是 `树的网址#owner=密钥`，在任何设备打开都能绑定主人身份。站长也可以在 D1 控制台里查出管理链接：

```sql
SELECT 'https://你的域名/t/' || id || '#owner=' || owner_key AS link, owner,
       datetime(created_at/1000, 'unixepoch') AS planted
FROM trees WHERE owner LIKE '%名字%' ORDER BY created_at DESC;
```

管理链接等于这棵树的钥匙，发给对方前请先确认对方是真正的主人。
