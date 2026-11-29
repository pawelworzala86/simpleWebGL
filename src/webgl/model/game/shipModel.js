import MovableModel from './movableModel.js'

export class ShipModel extends MovableModel{
    static modelName = 'ship'
    static modelScale = 0.15
    static gather = true
    static buildCost = Object.freeze({
        steel: 20,
        hydrogen: 5,
    })
}

export default ShipModel
