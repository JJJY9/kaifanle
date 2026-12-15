Component({
  properties: {
    dish: { type: Object, value: null },
    showAdd: { type: Boolean, value: true },
    favorite: { type: Boolean, value: false }
  },

  data: {
    imageFailed: false,
    spicyText: ''
  },

  observers: {
    dish(dish: any) {
      const levels =
        dish && Array.isArray(dish.spicyLevels) ? dish.spicyLevels : []
      let spicyText = ''
      if (levels.indexOf('特辣') > -1) {
        spicyText = '🌶🌶'
      } else if (levels.indexOf('中辣') > -1) {
        spicyText = '🌶'
      }
      this.setData({ imageFailed: false, spicyText })
    }
  },

  methods: {
    onImageError() {
      this.setData({ imageFailed: true })
    },

    onTap() {
      const dish = this.data.dish
      if (!dish || dish.status === 'off') {
        return
      }
      this.triggerEvent('select', { dish })
    },

    onAdd() {
      const dish = this.data.dish
      if (
        !dish ||
        dish.status === 'off' ||
        dish.status === 'soldout' ||
        dish.stock === 0
      ) {
        return
      }
      this.triggerEvent('add', { dish })
    },

    onFavorite() {
      const dish = this.data.dish
      if (!dish || dish.status === 'off') {
        return
      }
      this.triggerEvent('favorite', { dish })
    },

    onRecipe() {
      const dish: any = this.data.dish
      if (dish && (dish.recipe || dish.hasRecipe)) {
        this.triggerEvent('recipe', { dish })
      }
    }
  }
})
