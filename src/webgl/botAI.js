import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'
import CenterModel from './model/game/centerModel.js'
import ResourceModel from './model/game/resourceModel.js'
import { getStaticObstacles } from './collision.js'
import { getFormationSpacing } from './collisionGeometry.js'
import { createResourceShuttle } from './resourceShuttle.js'
import Player from './player.js'
import { getUnitTypes } from './game/settings.js'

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
        this.patrolPoints = null
        this.patrolCenter = null
        this.patrolBounds = null
        this.patrolFleetSize = 0
        this.patrolIndexByShip = new Map()
        this.nextPatrolAttemptByShip = new Map()
        this.patrolPathWarnings = new Set()
        this.nextAttackAttemptByShip = new Map()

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
        this.patrolIndexByShip.delete(entity)
        this.nextPatrolAttemptByShip.delete(entity)
        this.patrolPathWarnings.delete(entity)
        this.nextAttackAttemptByShip.delete(entity)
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
            const searchedLocation = time > sighting.lastSeen && activeShips.some((ship) =>
                Math.hypot(
                    ship.position[0] - sighting.position[0],
                    ship.position[2] - sighting.position[2]
                ) < 1
            )
            if (time - sighting.lastSeen > 30000 || enemy.health <= 0 ||
                !worldModels.includes(enemy) || searchedLocation) {
                this.knownEnemyLocations.delete(enemy)
            }
        }
    }

    getNearestResource(worldModels, center) {
        if (!center) return null
        return worldModels
            .filter((model) => model instanceof ResourceModel &&
                (typeof model.group !== 'string' || model.group === this.group))
            .sort((first, second) =>
                Math.hypot(first.position[0] - center.position[0],
                    first.position[2] - center.position[2]) -
                Math.hypot(second.position[0] - center.position[0],
                    second.position[2] - center.position[2])
            )[0] || null
    }

    dispatchMiningShips(time, worldModels, pathFinding) {
        const miners = this.ships.filter((ship) =>
            ship.defines?.gather === true &&
            worldModels.includes(ship) &&
            !ship.shuttlePaths
        )
        if (miners.length === 0) return
        if (!pathFinding) {
            throw new TypeError('BotAI requires pathfinding to dispatch mining ships.')
        }

        const center = worldModels.find((model) =>
            model instanceof CenterModel && model.group === this.group
        )
        const resource = this.getNearestResource(worldModels, center)
        if (!resource || !center) {
            if (!this.miningSetupWarning) {
                console.warn(`Bot "${this.group}" cannot mine without its resource and center models.`)
                this.miningSetupWarning = true
            }
            return
        }
        this.miningSetupWarning = false

        const reservedStations = new Set()
        const slotSpacing = worldModels.filter((model) => model instanceof MovableModel).reduce(
            (maximum, ship) => Math.max(maximum, getFormationSpacing(ship)),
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
        const unitTypes = getUnitTypes()
        const gathererType = Object.keys(unitTypes).find((type) =>
            unitTypes[type].defines.gather === true
        )
        const combatType = Object.keys(unitTypes).find((type) =>
            unitTypes[type].defines.canAttack === true
        )
        const miners = activeShips.filter((ship) => ship.defines?.gather === true)
        const battles = activeShips.filter((ship) => ship.defines?.canAttack === true)
        const enemyBattles = [...this.knownEnemyLocations.keys()].filter((model) =>
            model.defines?.canAttack === true &&
            worldModels.includes(model) &&
            model.health > 0
        )
        const center = worldModels.find((model) =>
            model instanceof CenterModel && model.group === this.group
        )
        if (!center) return null
        const resource = this.getNearestResource(worldModels, center)
        const desiredMiners = resource
            ? Math.min(resource.stations.length, battles.length >= 3 ? 3 : 2)
            : 0
        const hasEnemyContact = this.knownEnemyLocations.size > 0 ||
            this.retaliationTarget !== null
        const desiredBattles = combatType ? Math.min(
            6,
            Math.max(3, enemyBattles.length + (hasEnemyContact ? 1 : 0))
        ) : 0

        if (miners.length === 0 && desiredMiners > 0 && gathererType) {
            return gathererType
        }
        if (hasEnemyContact && battles.length < enemyBattles.length && combatType) {
            return combatType
        }
        if (miners.length < desiredMiners && gathererType) return gathererType
        if (battles.length < desiredBattles && combatType) return combatType
        return null
    }

    updateProduction(time, worldModels, buildUnit) {
        if (typeof buildUnit !== 'function' ||
            this.productionPromise ||
            time < this.nextProductionAttempt) return

        const modelType = this.getNextProductionType(worldModels)
        if (!modelType) return
        const cost = getUnitTypes()[modelType]?.defines.buildCost || {}
        if (Object.entries(cost).some(([resource, amount]) =>
            this.resources.storage[resource] < amount
        )) return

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

    getPatrolPoints(center, bounds) {
        const key = [...center.position, ...bounds.flat()].join(',')
        if (this.patrolPoints && this.patrolCenter === center && this.patrolBounds === key) {
            return this.patrolPoints
        }
        const spacing = 4
        const points = []
        const minX = Math.ceil((bounds[0][0] - center.position[0]) / spacing)
        const maxX = Math.floor((bounds[0][1] - center.position[0]) / spacing)
        const minZ = Math.ceil((bounds[1][0] - center.position[2]) / spacing)
        const maxZ = Math.floor((bounds[1][1] - center.position[2]) / spacing)
        const xs = new Set([bounds[0][0], bounds[0][1]])
        const zs = new Set([bounds[1][0], bounds[1][1]])
        for (let x = minX; x <= maxX; x++) xs.add(center.position[0] + x * spacing)
        for (let z = minZ; z <= maxZ; z++) zs.add(center.position[2] + z * spacing)
        for (const x of xs) {
            for (const z of zs) {
                points.push([x, center.position[1], z])
            }
        }
        points.sort((first, second) =>
            Math.hypot(first[0] - center.position[0], first[2] - center.position[2]) -
            Math.hypot(second[0] - center.position[0], second[2] - center.position[2]) ||
            Math.atan2(first[2] - center.position[2], first[0] - center.position[0]) -
            Math.atan2(second[2] - center.position[2], second[0] - center.position[0])
        )
        this.patrolPoints = points
        this.patrolCenter = center
        this.patrolBounds = key
        this.patrolIndexByShip.clear()
        return points
    }

    update(time, worldModels, pathFinding, buildUnit, mapBounds) {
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
        const battleShips = this.ships.filter((ship) =>
            ship.defines?.canAttack === true && worldModels.includes(ship)
        )
        if (this.patrolFleetSize !== battleShips.length) {
            this.patrolFleetSize = battleShips.length
            this.patrolIndexByShip.clear()
        }
        const center = this.buildings.find((building) =>
            building instanceof CenterModel && worldModels.includes(building)
        )
        const shots = []
        for (const ship of battleShips) {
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
                    const order = this.attackOrdersByShip.get(ship)
                    if (battleShips.length < 3 || !center || !mapBounds) {
                        if (order) {
                            ship.setPath([])
                            this.attackOrdersByShip.delete(ship)
                        }
                        continue
                    }
                    if (order && order.type !== 'patrol') {
                        ship.setPath([])
                        this.attackOrdersByShip.delete(ship)
                    }
                    if (order?.type === 'patrol' && ship.path.length > 0) continue
                    if (time < (this.nextPatrolAttemptByShip.get(ship) || 0)) continue
                    if (!pathFinding) {
                        throw new TypeError('BotAI requires pathfinding to patrol.')
                    }
                    this.nextPatrolAttemptByShip.set(ship, time + 1000)
                    const shipIndex = battleShips.indexOf(ship)
                    const points = this.getPatrolPoints(center, mapBounds).filter((point) => {
                        const angle = Math.atan2(
                            point[2] - center.position[2], point[0] - center.position[0]
                        )
                        const sector = Math.min(
                            battleShips.length - 1,
                            Math.floor((angle + Math.PI) / (2 * Math.PI) * battleShips.length)
                        )
                        return sector === shipIndex
                    })
                    let index = this.patrolIndexByShip.get(ship) ?? 0
                    const obstacles = getStaticObstacles(worldModels)
                    let assigned = false
                    for (let attempt = 0; attempt < Math.min(points.length, 8); attempt++) {
                        const destination = points[index % points.length]
                        index++
                        const path = pathFinding.findPath(
                            ship.position, destination, obstacles, ship
                        )
                        if (!path) continue
                        ship.setPath(path.map(([x, z]) => [x, ship.position[1], z]))
                        this.attackOrdersByShip.set(ship, { type: 'patrol', position: destination })
                        this.patrolPathWarnings.delete(ship)
                        assigned = true
                        break
                    }
                    if (!assigned && !this.patrolPathWarnings.has(ship)) {
                        console.warn(`Bot "${this.group}" cannot find a patrol path in its sector.`)
                        this.patrolPathWarnings.add(ship)
                    }
                    this.patrolIndexByShip.set(ship, index)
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
                    if (time < (this.nextAttackAttemptByShip.get(ship) || 0)) continue
                    this.nextAttackAttemptByShip.set(ship, time + 1000)
                    if (!pathFinding) {
                        throw new TypeError('BotAI requires pathfinding to dispatch attack ships.')
                    }
                    const path = pathFinding.findPath(
                        ship.position,
                        destination,
                        getStaticObstacles(worldModels),
                        ship
                    )
                    if (!path) {
                        console.warn(`Bot "${this.group}" cannot create an attack path.`)
                        this.attackOrdersByShip.delete(ship)
                        continue
                    }
                    ship.setPath(path.map(([x, z]) => [x, ship.position[1], z]))
                    this.attackOrdersByShip.set(ship, {
                        type: 'attack',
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

            ship.faceTarget(target, [
                ...getStaticObstacles(worldModels),
                ...worldModels.filter((other) => other instanceof MovableModel && other !== ship),
            ])
            this.nextShotByShip.set(ship, time + (ship.gun?.timeBetweenShots ?? 900))
            shots.push({ shooter: ship, target })
        }

        return shots
    }
}

export default BotAI
