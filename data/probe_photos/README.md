# data/probe_photos · 大脑勘探真图目录

放入 **约 20 张真实餐食照片**（手机随手拍原样即可，不必精修），用于
`scripts/probe_glm.py` 实测 GLM-4V-Flash 的识别/延迟/JSON 稳定性。

## 拍摄建议（覆盖真实场景，不要摆拍）

- 家常一餐（一盘菜/两菜一汤/盖浇饭/面条/饺子……）
- 外卖餐盒（混合多菜、有汤汁）
- 食堂/餐厅餐盘（多格多菜）
- 单品（一碗面/一个包子/一杯奶茶/一份水果）
- 光线差、角度斜、部分遮挡各留 1–2 张（真实长尾）

## 命名

`01.jpg` `02.jpg` ... 任意名字均可，脚本按扩展名抓取（jpg/jpeg/png/webp/bmp），
最多取前 20 张（按文件名排序）。

## 跑法

    # 有 ZHIPU_API_KEY 环境变量时
    python scripts/probe_glm.py

    # 先自测链路（1×1 假图）
    python scripts/probe_glm.py --dry-run

报告落在 data/dist/probe_report.md。
