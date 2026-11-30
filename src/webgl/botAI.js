import BattleModel from './model/game/battleModel.js'
import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'
import CenterModel from './model/game/centerModel.js'
import ResourceModel from './model/game/resourceModel.js'
import { getStaticObstacles } from './collision.js'
import { createResourceShuttle } from './resourceShuttle.js'
import Player from './player.js'

export class BotAI extends Player {
    constructor(group, entities = [], playerGroup = 'player') {
        if (typeof group !== 'string' || group === '' || group === playerGroup) {
            throw new TypeError('BotAI requires a non-player group name')
        }

        super(group)
        this.group = group
        this.playerGroup = playerGroup
        this.buildings = []
        this.ships = []
        this.retaliationTarget = null
        this.retaliationUntil = 0
        this.nextShotByShip = new Map()
        this.targetByShip = new Map()
        this.knownEnemyLocations = new Map()
        this.attackOrdersByShip = new Map()
        this.nextMiningAttemptByShip = new Map()
        this.miningSetupWarning = false
        this.productionPromise = null
        this.nextProductionAttempt = 0

        for (const entity of entities) this.addEntity(entity)
    }

    addEntity(entity) {
        if (entity.group !== this.group) {
            throw new TypeError(`Bot entity must belong to group "${this.group}"`)
        }

        const collection = entity instanceof MovableModel
            ? this.ships
            : this.buildings
        if (!collection.includes(entity)) collection.push(entity)
    }

    removeEntity(entity) {
        this.ships = this.ships.filter((ship) => ship !== entity)
        this.buildings = this.buildings.filter((building) => building !== entity)
        this.nextShotByShip.delete(entity)
        this.targetByShip.delete(entity)
        this.knownEnemyLocations.delete(entity)
        this.attackOrdersByShip.delete(entity)
        this.nextMiningAttemptByShip.delete(entity)
        if (this.retaliationTarget === entity) {
            this.retaliationTarget = null
            this.retaliationUntil = 0
        }
    }

    recordEnemySightings(time, worldModels) {
        const activeShips = this.ships.filter((ship) => worldModels.includes(ship))
        const enemyShips = worldModels.filter((model) =>
            model instanceof MovableModel &&
            typeof model.group === 'string' &&
            model.group !== this.group &&
            model.health > 0
        )

        for (const enemy of enemyShips) {
            const isVisible = activeShips.some((ship) =>
                Math.hypot(
                    ship.position[0] - enemy.position[0],
                    ship.position[2] - enemy.position[2]
                ) <= 3
            )
            if (isVisible) {
                this.knownEnemyLocations.set(enemy, {
                    target: enemy,
                    position: [...enemy.position],
                    lastSeen: time,
                })
            }
        }

        for (const [enemy, sighting] of this.knownEnemyLocations) {
            if (time - sighting.lastSeen > 30000 || enemy.health <= 0) {
                this.knownEnemyLocations.delete(enemy)
            }
        }
    }

    dispatchMiningShips(time, worldModels, pathFinding) {
        const miners = this.ships.filter((ship) =>
            ship.constructor.gather === true &&
            worldModels.includes(ship) &&
            !ship.shuttlePaths
        )
        if (miners.length === 0) return
        if (!pathFinding) {
            throw new TypeError('BotAI requires pathfinding to dispatch mining ships.')
        }

        const resource = worldModels.find((model) =>
            model instanceof ResourceModel && model.group === this.group
        )
        const center = worldModels.find((model) =>
            model instanceof CenterModel && model.group === this.group
        )
        if (!resource || !center) {
            if (!this.miningSetupWarning) {
                console.warn(`Bot "${this.group}" cannot mine without its resource and center models.`)
                this.miningSetupWarning = true
            }
            return
        }
        this.miningSetupWarning = false

        const reservedStations = new Set()
        const slotSpacing = miners.reduce(
            (maximum, ship) => Math.max(maximum, ship.collisionRadius * 2 + 0.16),
            0
        )
        const reservedResourcePoints = worldModels
            .filter((model) =>
                model instanceof MovableModel &&
                model.resourceModel === resource &&
                model.shuttlePaths &&
                model.shuttlePaths[0].length > 0
            )
            .map((model) => {
                const path = model.shuttlePaths[0]
                const point = path[path.length - 1]
                return [point[0], point[1], point[2]]
            })
        const reservedCenterPoints = worldModels
            .filter((model) =>
                model instanceof MovableModel &&
                model.resourceModel === resource &&
                model.shuttlePaths &&
                model.shuttlePaths[1].length > 0
            )
            .map((model) => {
                const path = model.shuttlePaths[1]
                const point = path[path.length - 1]
                return [point[0], point[1], point[2]]
            })
        const obstacles = getStaticObstacles(worldModels)

        for (let index = 0; index < miners.length; index++) {
            const ship = miners[index]
            if (time < (this.nextMiningAttemptByShip.get(ship) || 0)) continue
            this.nextMiningAttemptByShip.set(ship, time + 1000)

            const preferredOffset =
                (index - (miners.length - 1) / 2) * slotSpacing
            const candidateOffsets = [preferredOffset]
            for (let step = 1; step <= miners.length; step++) {
                candidateOffsets.push(
                    preferredOffset - step * slotSpacing,
                    preferredOffset + step * slotSpacing
                )
            }
            const shuttle = createResourceShuttle(
                ship,
                resource,
                center,
                pathFinding,
                obstacles,
                {
                    reservedStations,
                    reservedResourcePoints,
                    reservedCenterPoints,
                    candidateOffsets,
                    slotSpacing,
                }
            )
            if (!shuttle) {
                console.warn(`Bot "${this.group}" cannot create a resource shuttle path.`)
                continue
            }
            if (!resource.reserveStation(ship, shuttle.stationIndex)) {
                console.warn(`Bot "${this.group}" cannot reserve its resource station.`)
                continue
            }
            reservedStations.add(shuttle.stationIndex)
            reservedResourcePoints.push(shuttle.resourcePoint)
            reservedCenterPoints.push(shuttle.centerPoint)

            ship.setShuttlePaths(
                shuttle.shuttlePaths,
                resource,
                shuttle.stationIndex,
                [resource, center]
            )
        }
    }

    onShipHit(attacker, time) {
        if (!(attacker instanceof MovableModel) || attacker.group === this.group) return

        this.retaliationTarget = attacker
        this.retaliationUntil = time + 6000
        this.knownEnemyLocations.set(attacker, {
            target: attacker,
            position: [...attacker.position],
            lastSeen: time,
        })
    }

    getNextProductionType(worldModels) {
        const activeShips = this.ships.filter((ship) => worldModels.includes(ship))
        const miners = activeShips.filter((ship) => ship.constructor.gather === true)
        const battles = activeShips.filter((ship) => ship instanceof BattleModel)
        const enemyBattles = worldModels.filter((model) =>
            typeof model.group === 'string' &&
            model.group !== this.group &&
            model instanceof BattleModel &&
            model.health > 0
        )
        const hasMiningSite = worldModels.some((model) =>
            model instanceof ResourceModel && model.group === this.group
        ) && worldModels.some((model) =>
            model instanceof CenterModel && model.group === this.group
        )
        const resources = this.resources.storage
        const lowResources = resources.steel < 100 || resources.hydrogen < 25
        const desiredMiners = hasMiningSite && lowResources ? 2 : 1
        const hasEnemyContact = this.knownEnemyLocations.size > 0 ||
            this.retaliationTarget !== null
        const desiredBattles = Math.min(
            4,
            Math.max(1, enemyBattles.length + (hasEnemyContact ? 1 : 0))
        )

        if (hasEnemyContact && battles.length < desiredBattles) {
            return 'battle'
        }
        if (miners.length < desiredMiners) return 'ship'
        if (battles.length < desiredBattles) return 'battle'
        return null
    }

    updateProduction(time, worldModels, buildUnit) {
        if (typeof buildUnit !== 'function' ||
            this.productionPromise ||
            time < this.nextProductionAttempt) return

        const modelType = this.getNextProductionType(worldModels)
        if (!modelType) return

        this.nextProductionAttempt = time + 3000
        this.productionPromise = Promise.resolve()
            .then(() => buildUnit(modelType, this.group))
            .catch((error) => {
                console.error(`Bot "${this.group}" failed to build a unit:`, error)
            })
            .finally(() => {
                this.productionPromise = null
            })
    }

    update(time, worldModels, pathFinding, buildUnit) {
        this.dispatchMiningShips(time, worldModels, pathFinding)
        this.recordEnemySightings(time, worldModels)

        if (time >= this.retaliationUntil ||
            !worldModels.includes(this.retaliationTarget) ||
            this.retaliationTarget?.group === this.group ||
            this.retaliationTarget?.health <= 0) {
            this.retaliationTarget = null
        }
        this.updateProduction(time, worldModels, buildUnit)

        const enemyTargets = worldModels.filter((model) =>
            typeof model.group === 'string' &&
            model.group !== this.group &&
            model.damageable !== false &&
            model.health > 0 &&
            (model instanceof MovableModel || model instanceof BuildingModel)
        )
        const knownEnemyLocation = [...this.knownEnemyLocations.values()]
            .sort((first, second) => second.lastSeen - first.lastSeen)[0]
        const shots = []
        for (const ship of this.ships) {
            if (!(ship instanceof BattleModel) || !worldModels.includes(ship)) continue

            const isInSight = (target) => Math.hypot(
                ship.position[0] - target.position[0],
                ship.position[2] - target.position[2]
            ) <= 3
            let target = this.retaliationTarget &&
                enemyTargets.includes(this.retaliationTarget) &&
                isInSight(this.retaliationTarget)
                ? this.retaliationTarget
                : this.targetByShip.get(ship)
            if (!target || !enemyTargets.includes(target) || !isInSight(target)) {
                target = enemyTargets
                    .filter(isInSight)
                    .sort((first, second) =>
                        Math.hypot(
                            ship.position[0] - first.position[0],
                            ship.position[2] - first.position[2]
                        ) - Math.hypot(
                            ship.position[0] - second.position[0],
                            ship.position[2] - second.position[2]
                        )
                    )[0]
            }
            if (!target) {
                this.targetByShip.delete(ship)
                if (!knownEnemyLocation) {
                    if (this.attackOrdersByShip.has(ship)) {
                    ship.setPath([])
                    this.attackOrdersByShip.delete(ship)
                    }
                    continue
                }

                const destination = knownEnemyLocation.position
                const previousOrder = this.attackOrdersByShip.get(ship)
                const destinationChanged = !previousOrder ||
                    previousOrder.target !== knownEnemyLocation.target ||
                    Math.hypot(
                    previousOrder.position[0] - destination[0],
                    previousOrder.position[2] - destination[2]
                    ) > 0.75
                const stoppedShort = ship.path.length === 0 &&
                    Math.hypot(
                    ship.position[0] - destination[0],
                    ship.position[2] - destination[2]
                    ) > 0.75
                if (destinationChanged || stoppedShort) {
                    if (!pathFinding) {
                    throw new TypeError('BotAI requires pathfinding to dispatch attack ships.')
                    }
                    const path = pathFinding.findPath(
                    ship.position,
                    destination,
                    getStaticObstacles(worldModels),
                    ship.collisionRadius
                    )
                    if (!path) {
                    console.warn(`Bot "${this.group}" cannot create an attack path.`)
                    this.attackOrdersByShip.delete(ship)
                    continue
                    }
                    ship.setPath(path.map(([x, z]) => [x, ship.position[1], z]))
                    this.attackOrdersByShip.set(ship, {
                    target: knownEnemyLocation.target,
                    position: [...destination],
                    })
                }
                continue
            }

            this.targetByShip.set(ship, target)
            if (this.attackOrdersByShip.has(ship)) {
                ship.setPath([])
                this.attackOrdersByShip.delete(ship)
            }
            if (time < (this.nextShotByShip.get(ship) || 0)) continue

            ship.faceTarget(target)
            this.nextShotByShip.set(ship, time + 900)
            shots.push({ shooter: ship, target })
        }

        return shots
    }
}

export default BotAI
