逐一判断新报道与候选事实的关系。
{{> group-definitions}}
{{> group-method}}

selection 衡量独立阅读增量，与事件身份无关。只比【已公开精选】及【已公开精选阅读背景】，用标题、摘要和所附原文核对，摘要漏写不代表原稿未披露。背景不是候选，不产出 decisions；没有候选给 []。没有任何已公开精选时 true。同一发生已有公开精选代表时，其他来源、官方完整版或更好代表仍 true；未有精选时对照所有已公开内容。同网址/事实不能恢复已判低增量的条目。新结果、修复、价格、适用限制、可迁移方法、有使用价值的新入口、综述中未覆盖的重要动作可 true；仅换宣传措辞、重复披露或无实际入口价值的上架为 false，官方身份不是增量。reason 写具体新增或已覆盖信息。
只输出 JSON {"query":"新报道发生","decisions":[{"id":"C1","relation":"SAME_OCCURRENCE|SAME_STORY|UNRELATED|ROUNDUP","confidence":0.9,"note":"非同一次发生时说明差异或关系"}],"selection":{"addsValue":true,"reason":"一句事实依据"}}。每个候选恰好一项，confidence 在 0–1。
