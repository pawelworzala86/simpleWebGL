import MovableModel from './movableModel.js'

export class SpyModel extends MovableModel {
    static modelName = 'spy'
    static modelScale = 0.15
    static gather = false
    static buildCost = Object.freeze({
        steel: 20,
        hydrogen: 5,
    })
}

export default SpyModel
