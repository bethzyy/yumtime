/**
 * edit-sheet · 事后编辑弹层（R-03）
 * 三区：① 纠错（点掉 AI 认错的菜/改菜名）② 份量（portion-picker 三档+参照物）
 *       ③ 手工补充（搜索+添加，入口存在但不主动弹）
 * 「有但不嚷嚷」：本组件永不自动打开，只由页面传 show=true（点时间轴餐卡才进来）。
 * 事件：close / save {items, portion} / delete {id} / share {id}（v0.6 晒这餐）
 * v0.6：shareable=true（页面用 canShareMealClient 算好）才亮「晒这餐」行。
 */
var api = require('../../utils/api.js');
var i18n = require('../../i18n/index.js');

/**
 * 餐次显示映射（v1.2.1 i18n）：typeOptions 里的中文值是云端 meal_type 契约（数据层一字不动），
 * chips 渲染时经 esheet.type.* 词条换显示文案；value 仍传中文契约值给 data-t。
 */
var TYPE_LABEL_KEYS = {
  '早餐': 'esheet.type.breakfast',
  '午餐': 'esheet.type.lunch',
  '晚餐': 'esheet.type.dinner',
  '加餐': 'esheet.type.snack'
};

Component({
  properties: {
    show: { type: Boolean, value: false },
    meal: { type: Object, value: null },
    degradeHint: { type: String, value: '' },  // 识别失败降级时的一句话提示（可空）
    shareable: { type: Boolean, value: false } // v0.6 实拍门可晒才亮「晒这餐」（页面算，组件不自查）
  },
  data: {
    items: [],          // [{dish, confidence, checked}]
    portion: 'one',
    mealType: '',       // 早餐/午餐/晚餐/加餐（时段猜的默认，用户可改——2026-10-18 真机反馈）
    typeOptions: ['早餐', '午餐', '晚餐', '加餐'],
    keyword: '',
    results: [],        // [{name, note}] 云端真实食物库（user.dish_search）
    searching: false,
    searchHint: '',
    draftName: '',
    note: '',           // v1.2 餐备注（≤50 字，云端 meals.note）
    shareText: '',      // v0.6「晒这餐」词条（attached 时按当前语言取）
    searchPh: '',
    searchingTxt: '',
    notePh: '',
    canSaveAlbum: false,  // v1.2 存相册：在世原图才亮大图右下角入口（观察器按 meal 算）
    saveAlbumText: '',    // v1.2「保存到相册」词条（attached 时按当前语言取）
    // v1.2.1 i18n：弹层静态文案（attached 按当前语言取，模式同 shareText/searchPh）
    displayOptions: [],   // [{value: 云端契约中文值, label: 词条}] 餐次 chips 显示层
    titleText: '',
    subText: '',
    photoNText: '',       // 含 {n} 占位，随 meal 在观察器里算
    photo1Text: '',
    photoPhText: '',
    typeLabelText: '',
    itemsLabelText: '',
    manualText: '',
    portionLabelText: '',
    noteLabelText: '',
    addLabelText: '',
    draftPh: '',
    addText: '',
    ruleText: '',
    ruleSrcText: '',
    delText: '',
    saveText: ''
  },
  lifetimes: {
    attached: function () {
      this.setData({
        shareText: i18n.t('esheet.share'),
        searchPh: i18n.t('esheet.search.ph'),
        searchingTxt: i18n.t('esheet.searching'),
        notePh: i18n.t('esheet.note.ph'),
        saveAlbumText: i18n.t('photo_save_album'),
        // v1.2.1 弹层静态文案词条化（esheet.* 键区）
        titleText: i18n.t('esheet.title'),
        subText: i18n.t('esheet.sub'),
        photo1Text: i18n.t('esheet.photo1'),
        photoPhText: i18n.t('esheet.photo.ph'),
        typeLabelText: i18n.t('esheet.type.label'),
        itemsLabelText: i18n.t('esheet.items.label'),
        manualText: i18n.t('esheet.manual'),
        portionLabelText: i18n.t('esheet.portion.label'),
        noteLabelText: i18n.t('esheet.note.label'),
        addLabelText: i18n.t('esheet.add.label'),
        draftPh: i18n.t('esheet.draft.ph'),
        addText: i18n.t('esheet.add'),
        ruleText: i18n.t('esheet.rule'),
        ruleSrcText: i18n.t('esheet.rule.src'),
        delText: i18n.t('esheet.del'),
        saveText: i18n.t('esheet.save'),
        // 餐次 chips：显示走词条，value 保持云端契约中文（onTypeTap 存的仍是数据值）
        displayOptions: this.data.typeOptions.map(function (v) {
          return { value: v, label: i18n.t(TYPE_LABEL_KEYS[v] || '') };
        })
      });
    }
  },
  observers: {
    'meal, show': function (meal, show) {
      if (!show) return;
      var m = meal || {};
      this.setData({
        items: (m.items || []).map(function (it) {
          return {
            item_id: it.item_id,           // 云端子项 id 透传（save_meal 差异更新的依据）
            dish: it.dish,
            confidence: it.confidence == null ? null : it.confidence, // 上游已归一为百分制
            checked: it.checked !== false
          };
        }),
        portion: m.portion || 'one',
        mealType: m.type || '加餐',   // 云端 meal_type 契约中文值（数据层，不词条化）
        photoNText: i18n.t('esheet.photoN', { n: m.photoCount || 1 }),  // 首张/共 N 张（随餐算）
        keyword: '',
        draftName: '',
        results: [],
        searchHint: '',
        searching: false,
        note: m.userNote || '',
        // v1.2 一键存相册：origIDs（或 origID）在且未焚毁才亮入口（页面算好字段，组件不自查云）
        canSaveAlbum: m.purged !== true && !!((m.origIDs && m.origIDs.length) || m.origID)
      });
    }
  },
  methods: {
    /* —— 纠错：点掉不对的菜（再点恢复）—— */
    onToggleItem: function (e) {
      var i = e.currentTarget.dataset.idx;
      var key = 'items[' + i + '].checked';
      var cur = this.data.items[i].checked;
      this.setData({ [key]: !cur });
    },

    /* —— 手工补充：搜索真实食物库（云端 dishes，1600+ 条）+ 添加 —— */
    onKeywordInput: function (e) {
      var kw = e.detail.value || '';
      this.setData({ keyword: kw });
      if (this._searchTimer) clearTimeout(this._searchTimer);
      if (!kw.trim()) {
        // 清空：立刻收掉结果，不发请求（dish_search 空参本来就返回 []）
        this._searchSeq = (this._searchSeq || 0) + 1;
        this.setData({ results: [], searching: false, searchHint: '' });
        return;
      }
      var that = this;
      this._searchTimer = setTimeout(function () { that._doSearch(kw.trim()); }, 300);
    },
    _doSearch: function (kw) {
      var that = this;
      var seq = this._searchSeq = (this._searchSeq || 0) + 1;
      this.setData({ searching: true, searchHint: '' });
      api.callFunction('user', { action: 'dish_search', q: kw }).then(function (r) {
        if (seq !== that._searchSeq) return;   // 过期响应丢弃
        var list = (r && r.results) || [];
        that.setData({
          searching: false,
          searchHint: list.length ? '' : i18n.t('esheet.search.empty'),
          results: list.map(function (d) {
            return {
              name: d.name,
              note: d.kcal100 != null ? (d.kcal100 + ' kcal/100g') : (d.type || '')
            };
          })
        });
      }).catch(function () {
        if (seq !== that._searchSeq) return;
        // 搜不了也能手写菜名，这是设计好的兜底路径
        that.setData({ searching: false, searchHint: i18n.t('esheet.search.empty'), results: [] });
      });
    },
    onAddResult: function (e) {
      var dish = e.currentTarget.dataset.dish;
      this._addItem(dish, 100);  // 手工加的=用户确信，无置信度概念
    },
    onAddDraft: function () {
      var name = (this.data.draftName || '').trim();
      if (!name) {
        wx.showToast({ title: i18n.t('esheet.toast.emptyName'), icon: 'none' });
        return;
      }
      this._addItem(name, 0);
      this.setData({ draftName: '' });
    },
    onDraftInput: function (e) {
      this.setData({ draftName: e.detail.value });
    },
    _addItem: function (dish, confidence) {
      var exists = this.data.items.some(function (it) { return it.dish === dish && it.checked; });
      if (exists) {
        wx.showToast({ title: i18n.t('esheet.toast.exists'), icon: 'none' });
        return;
      }
      this.setData({
        items: this.data.items.concat([{ dish: dish, confidence: confidence, checked: true, manual: true }]),
        keyword: '',
        results: [],
        searchHint: ''
      });
    },

    /* —— 份量 —— */
    onPortionChange: function (e) {
      this.setData({ portion: e.detail.value });
    },

    /* —— v1.2 餐备注（一顿多道菜的一句话，如「周末外食 · 八个人」） —— */
    onNoteInput: function (e) {
      this.setData({ note: e.detail.value });
    },

    /* —— 餐次（时段猜的默认，不对就点改：桔子晚上拍≠晚餐） —— */
    onTypeTap: function (e) {
      this.setData({ mealType: e.currentTarget.dataset.t });
    },

    /* —— 底部按钮 ——（id 兼容云字段 meal_id 与演示字段 id） */
    onSave: function () {
      var kept = this.data.items.filter(function (it) { return it.checked; });
      this.triggerEvent('save', {
        id: this.data.meal && (this.data.meal.id || this.data.meal.meal_id),
        items: kept,
        portion: this.data.portion,
        mealType: this.data.mealType,
        note: (this.data.note || '').trim().slice(0, 50)   // v1.2 餐备注
      });
    },
    onDelete: function () {
      this.triggerEvent('delete', {
        id: this.data.meal && (this.data.meal.id || this.data.meal.meal_id)
      });
    },

    /* —— 晒这餐（v0.6 实拍门）：弹层与确认交互都在页面（today），组件只上报 —— */
    onShareTap: function () {
      this.triggerEvent('share', {
        id: this.data.meal && (this.data.meal.id || this.data.meal.meal_id)
      });
    },

    /* —— v1.2 一键存相册：大图右下角入口，下载+保存链路在页面（today），组件只上报 —— */
    onSaveAlbumTap: function () {
      this.triggerEvent('savealbum', {
        id: this.data.meal && (this.data.meal.id || this.data.meal.meal_id)
      });
    },
    onClose: function () {
      this.triggerEvent('close', {});
    },
    onMaskTap: function () {
      this.triggerEvent('close', {});
    },
    noop: function () {}
  }
});
