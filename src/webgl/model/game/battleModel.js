import MovableModel from './movableModel.js'

export class BattleModel extends MovableModel{
    static modelName = 'battle'
    static modelScale = 0.75
    static gather = false
    static buildCost = Object.freeze({
        steel: 40,
        hydrogen: 10,
    })
}

export default BattleModel
