# -*- coding: utf-8 -*-
"""
build_food_notes.py —— kb_food_notes 种子生成器（v0.6 文化小注词典 v1）
口径：product-design-v0.6.html §02+（30 国 × top 3-5 菜 · 中英双语 · 人工编审）
诚实边界：本脚本是【草稿起草】，每条 reviewed=false 待人工复核后翻 true；
        src 统一标注草稿来源，人工复核时逐条补真实出处。
幂等：重复运行输出逐字节一致（updated_at 固定为种子版本号）。
"""
import json
import os

# (code, zh, en, [(dish_zh, dish_en, note_zh, note_en), ...])
DATA = [
    ("CN", "中国", "China", [
        ("米饭", "Rice", "南方一日三餐的主角，餐桌上一切菜的陪衬与底色。", "The staple of southern tables, the quiet base under every dish."),
        ("麻婆豆腐", "Mapo tofu", "川菜代表，麻来自花椒、辣来自豆瓣酱，讲究麻辣烫嫩。", "Sichuan classic: numbing peppercorn, hot bean paste, silky tofu."),
        ("饺子", "Dumplings", "北方年节的仪式感，形似元宝，包的是团圆。", "Northern festival ritual, shaped like gold ingots, stuffed with reunion."),
        ("炒饭", "Fried rice", "隔夜饭的最好归宿，家家有自己的配料表。", "The best destiny of leftover rice; every family has its own mix."),
        ("火锅", "Hotpot", "围炉而坐，锅里翻滚的是热闹本身。", "Friends around a rolling pot — the dish is the gathering."),
    ]),
    ("US", "美国", "United States", [
        ("汉堡", "Burger", "从路边摊到米其林都有它的位置，美式快餐的图腾。", "From street carts to fine dining, the icon of American fast food."),
        ("沙拉", "Salad", "健康潮流的代名词，纽约客的午餐常见选项。", "The byword for eating light; a New York lunch regular."),
        ("贝果", "Bagel", "纽约客边走边吃的早餐，先煮后烤的嚼劲是灵魂。", "The walk-and-eat breakfast of New Yorkers; boiled then baked."),
        ("烤牛排", "Steak", "牛排文化的大本营，讲究部位与熟成。", "Home of steak culture, serious about cuts and aging."),
        ("芝士通心粉", "Mac & cheese", "从童年餐桌到慰藉食物的国民级存在。", "From kids' tables to comfort food, a national staple."),
    ]),
    ("JP", "日本", "Japan", [
        ("寿司", "Sushi", "江户前的快餐出身，如今是季节与手艺的浓缩。", "Born as Edo fast food, now a distillation of season and craft."),
        ("味噌汤", "Miso soup", "日本家庭一天的开始，一碗汤看得出各家的口味。", "The start of a Japanese family's day; every household tastes different."),
        ("玉子烧", "Tamagoyaki", "便当盒里的甜咸之争，关东偏甜关西偏咸。", "Sweet in the east, salty in the west — the bento debate."),
        ("天妇罗", "Tempura", "江户庶民的外来料理，面衣薄脆才算及格。", "A foreign dish made Edo-common; thin crackling batter or nothing."),
        ("拉面", "Ramen", "一碗汤底熬一家店，排队是基本礼仪。", "One shop, one broth; queuing is part of the ritual."),
    ]),
    ("KR", "韩国", "South Korea", [
        ("泡菜", "Kimchi", "家家有泡菜缸，越冬的智慧也是餐桌的底味。", "Every home has a crock; winter wisdom and the base note of the table."),
        ("石锅拌饭", "Bibimbap", "锅底的锅巴是精华，拌得越乱越好吃。", "The scorched rice at the bottom is the prize; mix it messy."),
        ("烤肉", "Korean BBQ", "自己动手翻烤，配生菜蒜片和一杯烧酒。", "Grill it yourself; wrap in lettuce with garlic, pour some soju."),
        ("炸鸡", "Korean fried chicken", "炸鸡配啤酒（치맥）是周五夜晚的官方语言。", "Chicken and beer — 'chimaek' — is the official language of Friday night."),
    ]),
    ("GB", "英国", "United Kingdom", [
        ("炸鱼薯条", "Fish & chips", "海边码头的国菜，醋是传统浇头。", "The seaside national dish; vinegar is the traditional topping."),
        ("司康饼", "Scones", "下午茶灵魂，先涂奶油还是先涂果酱是百年之争。", "Soul of afternoon tea; cream-first or jam-first is a century-old war."),
        ("英式早餐", "Full English breakfast", "豆子、香肠、蛋、烤番茄一套齐上，撑到下午。", "Beans, sausage, eggs and tomato — full until late afternoon."),
        ("牧羊人派", "Shepherd's pie", "土豆泥盖住炖肉，家的味道藏在烤箱里。", "Mashed potato over stewed lamb; home smells like the oven."),
    ]),
    ("FR", "法国", "France", [
        ("法棍", "Baguette", "清晨夹在腋下带回家，脆壳是国家名片。", "Carried home under an arm each morning; the crust is a national ID."),
        ("可颂", "Croissant", "黄油折叠出千层，配咖啡就是早晨。", "Butter folded a hundred times; with coffee it is morning itself."),
        ("红酒炖牛肉", "Beef bourguignon", "勃艮第农家菜登堂入室，慢炖是唯一秘诀。", "A Burgundy farm dish gone grand; slow braising is the only secret."),
        ("洋葱汤", "French onion soup", "焦糖化洋葱熬出甜，顶上一层焗奶酪。", "Caramelized onions for sweetness, a lid of melted cheese."),
    ]),
    ("DE", "德国", "Germany", [
        ("德式香肠", "Bratwurst", "三百种香肠各有产地规矩，配酸菜或面包。", "Three hundred sausages, each with hometown rules; sauerkraut or bread."),
        ("椒盐卷饼", "Pretzel", "碱水揉出的深色脆壳，啤酒馆的标配。", "Dark crust from lye water; the beer hall's standard companion."),
        ("烤猪肘", "Pork knuckle", "外脆里嫩，巴伐利亚啤酒园的重头戏。", "Crisp outside, tender inside; the Bavarian beer garden headliner."),
        ("黑麦面包", "Rye bread", "扎实微酸，北德餐桌的日常底座。", "Dense and sourish, the daily base of northern tables."),
    ]),
    ("IT", "意大利", "Italy", [
        ("意面", "Pasta", "形状数百种，酱与面的搭配是地方身份。", "Hundreds of shapes; sauce-pairing is local identity."),
        ("披萨", "Pizza", "那不勒斯的平民发明，玛格丽特是国旗三色。", "A Naples invention for the people; Margherita wears the flag."),
        ("意式浓缩", "Espresso", "站在吧台一口喝完，意大利人的一天从这开始。", "Downed standing at the bar; Italy starts here."),
        ("提拉米苏", "Tiramisù", "「带我走」的甜点，咖啡与马斯卡彭的和解。", "The 'pick me up' dessert; coffee meets mascarpone."),
    ]),
    ("TH", "泰国", "Thailand", [
        ("冬阴功", "Tom yum", "酸辣虾汤，香茅柠檬叶打出热带的层次。", "Hot-sour shrimp soup; lemongrass and lime leaf build the tropics."),
        ("泰式炒河粉", "Pad Thai", "街头炒锅的国民菜，甜酸咸一味不少。", "The national street wok dish; sweet, sour, salty — all present."),
        ("芒果糯米饭", "Mango sticky rice", "椰浆糯米配熟芒果，甜点是主食的延伸。", "Coconut sticky rice with ripe mango; dessert extends the staple."),
        ("青木瓜沙拉", "Som tam", "舂出来的爽脆，辣度请提前说好。", "Pounded crisp; agree on the chili level first."),
    ]),
    ("AU", "澳大利亚", "Australia", [
        ("肉派", "Meat pie", "加油站到面包房都卖，一只手握住的国民快餐。", "Sold at servo and bakery alike; a national snack held in one hand."),
        ("牛油果吐司", "Avocado toast", "咖啡馆文化的招牌，配一杯小白咖啡。", "Cafe culture's poster child; order it with a flat white."),
        ("帕夫洛娃蛋糕", "Pavlova", "蛋白霜的脆壳与绵心，与新西兰的百年著作权之争。", "Meringue crisp outside, marshmallow in; a century-old feud with NZ."),
        ("小白咖啡", "Flat white", "澳洲咖啡名片，奶沫比拿铁更薄更顺。", "Australia's coffee card; thinner, smoother foam than a latte."),
    ]),
    ("CA", "加拿大", "Canada", [
        ("枫糖浆", "Maple syrup", "枫树汁熬出的国礼，煎饼的灵魂伴侣。", "Boiled-down maple sap, the national gift and pancake's soulmate."),
        ("肉汁奶酪薯条", "Poutine", "薯条+奶酪凝块+肉汁，魁北克的深夜发明。", "Fries, cheese curds, gravy — Quebec's late-night invention."),
        ("烟熏三文鱼", "Smoked salmon", "西海岸原住民的烟熏手艺延续至今。", "West coast First Nations smoking craft, alive today."),
        ("蒙特利尔贝果", "Montreal bagel", "蜂蜜水里煮过再柴火烤，比纽约表亲更甜更紧。", "Boiled in honey water, wood-fired; sweeter and tighter than its NY cousin."),
    ]),
    ("NZ", "新西兰", "New Zealand", [
        ("烤羊排", "Lamb chops", "人比羊少的国家，羊肉自有底气。", "In a country with more sheep than people, lamb needs no pitch."),
        ("毛利窑烤", "Hangi feast", "毛利传统地热窑烤，慢到需要一整个上午。", "Māori earth-oven feast; slow enough to take a whole morning."),
        ("蜂窝太妃冰淇淋", "Hokey pokey ice cream", "蜂蜜太妃脆粒拌香草冰淇淋，童年的味道。", "Vanilla with honeycomb toffee bits; the taste of childhood."),
        ("奶油水果蛋白蛋糕", "Pavlova", "与澳洲各执一词，反正好吃是真的。", "Australia disagrees about who owns it; delicious either way."),
    ]),
    ("ES", "西班牙", "Spain", [
        ("海鲜饭", "Paella", "瓦伦西亚的稻田产物，锅底那层饭焦最抢手。", "Born in Valencia's rice fields; the bottom crust goes first."),
        ("塔帕斯", "Tapas", "小碟配酒，一晚上能吃遍半条街。", "Small plates with drinks; half a street in one evening."),
        ("西班牙土豆饼", "Tortilla española", "鸡蛋土豆洋葱三样，冷热都好吃的国民菜。", "Egg, potato, onion — three things, national dish, good hot or cold."),
        ("伊比利亚火腿", "Jamón ibérico", "橡果喂养的黑蹄猪，切薄片常温吃。", "Acorn-fed black-hoof pigs; sliced thin, served at room temperature."),
    ]),
    ("PT", "葡萄牙", "Portugal", [
        ("葡式蛋挞", "Pastéis de nata", "里斯本修道院的遗产，焦黑的表面才正宗。", "A Lisbon monastery's legacy; the scorched spots are the real thing."),
        ("烤沙丁鱼", "Grilled sardines", "六月圣安东尼节满街炭火香。", "June's St. Anthony festival fills streets with charcoal smoke."),
        ("鳕鱼干", "Bacalhau", "据说有三百种做法，国民说一年吃不重样。", "They claim 365 recipes — one for every day of the year."),
    ]),
    ("RU", "俄罗斯", "Russia", [
        ("罗宋汤", "Borscht", "甜菜根染红的汤，配一勺酸奶油。", "Beet-red soup; finish with a spoon of sour cream."),
        ("俄式饺子", "Pelmeni", "西伯利亚冻着的储备粮，煮完连汤喝。", "Siberia's frozen reserve; eat them with their broth."),
        ("荞麦粥", "Kasha", "从小吃到大的家常底味。", "The everyday taste Russians grow up on."),
        ("黑面包", "Black bread", "微酸扎实，红菜汤的终身搭档。", "Sour, dense; borscht's partner for life."),
    ]),
    ("VN", "越南", "Vietnam", [
        ("河粉", "Phở", "牛骨熬透的清汤，香草豆芽自己加。", "Clear beef-bone broth; herbs and sprouts added by you."),
        ("越南三明治", "Bánh mì", "法棍夹进越式馅料，殖民史的意外美味。", "A baguette stuffed Vietnamese-style; colonialism's accidental gift."),
        ("夏卷", "Summer rolls", "米纸裹鲜虾香草，蘸鱼露酸甜汁。", "Rice paper around shrimp and herbs; dip in sweet-sour fish sauce."),
        ("滴漏咖啡", "Vietnamese drip coffee", "金属滴壶慢滴，炼乳打底搅着喝。", "Slow metal filter onto condensed milk; stir and drink."),
    ]),
    ("IN", "印度", "India", [
        ("咖喱", "Curry", "其实没有一种菜叫咖喱，每个邦都有自己的香料配比。", "No single dish called curry — every state keeps its own spice math."),
        ("印度香饭", "Biryani", "米肉分层焖蒸，开盖香气先上桌。", "Rice and meat layered and sealed; the aroma arrives first."),
        ("印度烤饼", "Naan", "泥炉贴壁烤出泡，趁热撕着蘸酱吃。", "Blistered on tandoor walls; tear it hot and dip."),
        ("豆糊", "Dal", "最朴素的国民蛋白，家家一锅。", "The humblest national protein; a pot in every home."),
    ]),
    ("PH", "菲律宾", "Philippines", [
        ("醋焖鸡", "Adobo", "醋与酱油焖出的国菜，保存智慧变成风味。", "Vinegar and soy stew; a preservation trick became the national dish."),
        ("烤乳猪", "Lechon", "节庆的排面，脆皮是全场焦点。", "The festival centerpiece; the crackling steals the show."),
        ("酸汤", "Sinigang", "罗望子打头酸的汤，酸得开胃。", "Tamarind-led sour soup; sour in the best way."),
    ]),
    ("MY", "马来西亚", "Malaysia", [
        ("椰浆饭", "Nasi lemak", "椰奶煮的饭配辣椒酱，从早餐吃到宵夜。", "Coconut-milk rice with sambal; breakfast through midnight."),
        ("沙嗲", "Satay", "炭火烤串配花生酱，路边摊的灵魂。", "Charcoal skewers with peanut sauce; street stall soul."),
        ("肉骨茶", "Bak kut teh", "药材炖排骨汤，配油条蘸汤吃。", "Herbal pork-rib soup; dip fried dough in the broth."),
        ("榴莲", "Durian", "果王自有脾气，爱恨都很浓烈。", "The king of fruits has moods; love and hate both run strong."),
    ]),
    ("NL", "荷兰", "Netherlands", [
        ("生鲱鱼", "Herring", "拎着尾巴仰头一口，是本地人的成人礼。", "Grab the tail, tip your head back — a local rite of passage."),
        ("荷兰煎饼", "Pannenkoeken", "大如餐盘，甜咸都行，卷起来吃。", "Plate-sized; sweet or savory, rolled up."),
        ("炸肉卷", "Bitterballen", "酒吧下酒菜，内里是浓肉酱的爆浆。", "Bar snack with a molten ragout core."),
    ]),
    ("BR", "巴西", "Brazil", [
        ("黑豆炖肉", "Feijoada", "黑豆炖猪杂的国菜，传统上周三周六吃。", "Black beans with pork, the national dish; Wednesdays and Saturdays by tradition."),
        ("巴西烤肉", "Churrasco", "烤肉郎提着串到桌边现切，绿牌翻红牌停。", "Passadores carve at your table; green card for more, red to stop."),
        ("巴西莓碗", "Açaí bowl", "亚马孙浆果打成冰沙碗，健身房的救赎。", "Amazonian berry blended into a bowl; the gym-goer's absolution."),
    ]),
    ("MX", "墨西哥", "Mexico", [
        ("塔可", "Taco", "玉米饼是底座，馅料是各省方言。", "The tortilla is the base; fillings are regional dialects."),
        ("玉米粽", "Tamale", "玉米面团裹馅叶蒸，街边蒸汽篮里都有。", "Masa and filling steamed in husks; find them in street steamers."),
        ("牛油果酱", "Guacamole", "石臼现捣才对，柠檬汁防氧化是常识。", "Best pounded in a molcajete; lime against browning is common sense."),
        ("莫雷酱", "Mole", "巧克力入菜不是甜点，是墨西哥的复杂与骄傲。", "Chocolate in a sauce, not dessert — Mexican complexity and pride."),
    ]),
    ("AR", "阿根廷", "Argentina", [
        ("阿萨多烤肉", "Asado", "周末的炭火仪式，烤肉人是全场的尊敬对象。", "The weekend charcoal ritual; the asador earns the room's respect."),
        ("馅饼", "Empanadas", "褶子折法就是产地签名，一打起步。", "The fold pattern is a province's signature; start with a dozen."),
        ("马黛茶", "Mate", "一个壶一个吸管轮流喝，分享的社交货币。", "One gourd, one bombilla, shared around — social currency."),
    ]),
    ("EG", "埃及", "Egypt", [
        ("库莎丽", "Koshari", "米饭扁豆意面一锅烩，街头国民饭。", "Rice, lentils and pasta in one bowl; the street's national plate."),
        ("埃及皮塔饼", "Aish baladi", "全麦口袋饼，名字直译是「生活」。", "Whole-wheat pocket bread; the name literally means 'life'."),
        ("炸鹰嘴豆饼", "Taameya", "埃及版法拉费，皮更酥内更绿。", "Egypt's falafel, made with fava — crisper shell, greener heart."),
    ]),
    ("ID", "印度尼西亚", "Indonesia", [
        ("巴东牛肉", "Rendang", "椰浆慢熬到收干，曾被评为世界最美味。", "Coconut-braised until dry; once voted the world's most delicious dish."),
        ("印尼炒饭", "Nasi goreng", "甜酱油炒出焦香，配虾片和煎蛋。", "Sweet soy for wok-char; served with crackers and a fried egg."),
        ("加多加多", "Gado-gado", "花生酱拌一切时蔬，雅加达的沙拉。", "Everything-vegetable salad under peanut sauce; Jakarta's answer."),
        ("沙嗲", "Satay", "群岛通行的小串，马六甲两岸的共同语言。", "Skewers spoken across the archipelago, and the strait's shared tongue."),
    ]),
    ("BE", "比利时", "Belgium", [
        ("华夫饼", "Waffles", "布鲁塞尔饼格深、列日饼带糖珠，各有党派。", "Brussels grids are deep, Liège carry sugar pearls; pick a side."),
        ("淡菜薯条", "Moules-frites", "一锅青口配一份薯条，海边的标配。", "A pot of mussels, a cone of fries; the seaside standard."),
        ("果仁糖巧克力", "Pralines", "夹心巧克力的发明地，礼盒比明信片体面。", "Birthplace of the filled praline; a gift box beats a postcard."),
    ]),
    ("CH", "瑞士", "Switzerland", [
        ("芝士火锅", "Cheese fondue", "长叉子搅进面包块，掉了要请全场一杯。", "Long fork, bread cubes; drop yours and you buy the table a round."),
        ("烤奶酪", "Raclette", "半轮奶酪烤化刮下，浇在土豆酸黄瓜上。", "Half a wheel melted and scraped over potatoes and pickles."),
        ("苏黎世小牛肉", "Zürcher Geschnetzeltes", "奶油白酒烩小牛肉片，配煎土豆丝饼。", "Cream-white wine veal strips with shredded potato rosti."),
    ]),
    ("PL", "波兰", "Poland", [
        ("波兰饺子", "Pierogi", "甜咸馅都有，圣诞夜的十二道菜之一。", "Sweet or savory; one of the twelve Christmas Eve courses."),
        ("红菜汤", "Barszcz", "清亮的甜菜汤，配小饺子乌姆卡。", "Clear beet broth with tiny uszka dumplings."),
        ("猎人炖肉", "Bigos", "酸菜鲜肉炖一锅越放越香，猎人的行军粮。", "Sauerkraut and meat that improves with days; hunter's march food."),
    ]),
    ("CZ", "捷克", "Czechia", [
        ("奶油酱牛肉", "Svíčková", "奶油酸蔓越莓酱浇牛肉，配面团子。", "Cream-cranberry sauce over beef, with bread dumplings."),
        ("烤猪膝", "Roast pork knee", "啤酒馆的巨物，一个人吃是挑战。", "The beer hall giant; soloing it is a challenge."),
        ("面团子", "Knedlíky", "不是面包不是面，专司吸汤。", "Not bread, not pasta — its whole job is soaking sauce."),
    ]),
    ("TR", "土耳其", "Türkiye", [
        ("烤肉", "Kebab", "旋转烤肉的故乡，从街角转到全世界。", "Home of the döner; from street corners to the whole world."),
        ("果仁蜜饼", "Baklava", "四十层酥皮浸糖浆，配一杯浓红茶。", "Forty phyllo layers in syrup; drink with strong black tea."),
        ("土耳其早餐", "Kahvaltı", "十几个小碟铺满桌，吃的是慢慢来。", "A dozen little dishes; the point is to take your time."),
        ("土耳其披萨", "Pide", "船形薄饼烤到边上翘，蛋黄卧中央。", "Boat-shaped flatbread, edges curled, egg yolk amidships."),
    ]),
]

SRC_DRAFT = "v0.6 词典草稿 · 待人工复核（常识性饮食文化整理，未经逐条原始出处核对）"
SEED_VERSION = "2026-10-24T00:00:00+08:00"

def build():
    docs = []
    for code, zh, en, dishes in DATA:
        docs.append({
            "_id": code,
            "country": zh,
            "country_en": en,
            "dishes": [
                {"zh": d[0].strip(), "en": d[1], "note_zh": d[2], "note_en": d[3], "src": SRC_DRAFT}
                for d in dishes
            ],
            "reviewed": False,
            "updated_at": SEED_VERSION,
        })
    return docs

def main():
    docs = build()
    out = os.path.join(os.path.dirname(__file__), "..", "data", "import", "kb_food_notes.json")
    out = os.path.normpath(out)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(docs, f, ensure_ascii=False, indent=2)
        f.write("\n")
    n_dishes = sum(len(d["dishes"]) for d in docs)
    # 自检：码不重、菜名不空、双语齐全
    codes = [d["_id"] for d in docs]
    assert len(codes) == len(set(codes)), "country code dup"
    for d in docs:
        assert d["dishes"], f"{d['_id']} no dishes"
        for x in d["dishes"]:
            assert x["zh"].strip() and x["en"] and x["note_zh"] and x["note_en"], f"{d['_id']} bad dish {x}"
    print(f"ok: {len(docs)} countries, {n_dishes} dishes -> {out}")

if __name__ == "__main__":
    main()
