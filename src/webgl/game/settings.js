import MovableModel from '../model/game/movableModel.js'

export function getUnitTypes() {
    return {
        ship: {
            model: MovableModel,
            displayName: 'KOPARKA',
            displayRole: 'STATEK WYDOBYWCZY',
            displayClass: 'WYDOBYWCZA',
            defines: {
                modelName: 'ship',
                modelScale: 0.15,
                gather: true,
                canAttack: false,
                visionRadius: 12,
                buildCost: Object.freeze({
                    steel: 20,
                    hydrogen: 5,
                }),
            }
        },
        battle: {
            model: MovableModel,
            displayName: 'BATTLE',
            displayRole: 'STATEK BATTLE',
            displayClass: 'BATTLE',
            defines: {
                modelName: 'battle',
                modelScale: 0.75,
                gather: false,
                canAttack: true,
                visionRadius: 12,
                buildCost: Object.freeze({
                    steel: 40,
                    hydrogen: 10,
                }),
            }
        },
        spy: {
            model: MovableModel,
            displayName: 'SPY-SATELITE',
            displayRole: 'STATEK ZWIADOWCZY',
            displayClass: 'ZWIADOWCZA',
            defines: {
                modelName: 'spy',
                modelScale: 0.15,
                gather: false,
                canAttack: false,
                visionRadius: 18,
                buildCost: Object.freeze({
                    steel: 20,
                    hydrogen: 5,
                })
            }
        },
    }
}

export function getResourceTypes(){
    return {
        energy: {
            displayName: 'ENERGIA',
        },
        steel: {
            displayName: 'STAL',
        },
        hydrogen: {
            displayName: 'WODÓR',
        },
    }
}