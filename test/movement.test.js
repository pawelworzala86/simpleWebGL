import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const context = {}
runInNewContext(readFileSync(new URL('../dist/gl-matrix-min.js', import.meta.url), 'utf8'), context)
globalThis.glMatrix = context.glMatrix

const { default: MovableModel } = await import('../src/webgl/model/game/movableModel.js')
const { getUnitTypes } = await import('../src/webgl/game/settings.js')
const { default: BuildingModel } = await import('../src/webgl/model/game/buildingModel.js')
const { default: CenterModel } = await import('../src/webgl/model/game/centerModel.js')
const { default: ResourceModel } = await import('../src/webgl/model/game/resourceModel.js')
const { default: PathFinding } = await import('../src/webgl/pathFinding.js')
const { default: updateMovements } = await import('../src/webgl/movement.js')
const { createResourceShuttle } = await import('../src/webgl/resourceShuttle.js')
const { default: BotAI } = await import('../src/webgl/botAI.js')
const { default: Engine, createStartingLayout } = await import('../src/webgl/engine.js')
const { default: Player } = await import('../src/webgl/player.js')
const { trySpendResources } = await import('../src/webgl/resources.js')
const { firstObstacleHit } = await import('../src/webgl/collision.js')
const { default: installCommands } = await import('../src/webgl/commands.js')
const { createProjectile, updateProjectiles } = await import('../src/webgl/projectiles.js')
const { sweepModels } = await import('../src/webgl/collisionGeometry.js')

const unitTypes = getUnitTypes()

function setUnitType(model, type) {
    model.defines = { ...unitTypes[type].defines, unitType: type }
    return model
}

function boxGeometry(min, max) {
    const [x0, y0, z0] = min
    const [x1, y1, z1] = max
    return {
        position: [x0,y0,z0, x1,y0,z0, x1,y1,z0, x0,y1,z0,
            x0,y0,z1, x1,y0,z1, x1,y1,z1, x0,y1,z1],
        indices: [0,1,2, 0,2,3, 4,5,6, 4,6,7, 0,3,7, 0,7,4,
            1,2,6, 1,6,5, 0,1,5, 0,5,4, 3,2,6, 3,6,7],
    }
}

function mover(position, radius = 0.3) {
    const model = Object.create(MovableModel.prototype)
    Object.assign(model, {
        position: [...position], model: glMatrix.mat4.create(),
        path: [], pathIndex: 0, speed: 5, collisionRadius: radius,
        rotationY: 0, pitch: 0, roll: 0, targetRoll: 0,
        avoidanceAngle: 0, avoidanceClearTime: 0, flightVelocity: glMatrix.vec3.create(),
        movementVelocity: [0, 0],
        turnSpeed: Math.PI * 2, shuttlePaths: null, shuttleTargets: null,
        shuttleLegIndex: 0, resourceModel: null, resourceStationIndex: null,
        isGathering: false, gatheredResources: null, gatherRequestId: 0,
        isPlayerControlled: false, defines: {}, attackTarget: null, attackRange: 0,
        pathRetryTime: 0, pathBlockedWarning: false,
        trafficProgressPath: null, trafficBestDistance: 0, trafficWaitTime: 0,
        collisionGeometry: boxGeometry(
            [-radius - 0.05, -radius - 0.05, -radius - 0.05],
            [radius + 0.05, radius + 0.05, radius + 0.05]
        ),
        bbox: {
            min: [-radius - 0.05, -radius - 0.05, -radius - 0.05],
            max: [radius + 0.05, radius + 0.05, radius + 0.05],
        },
    })
    return model
}

function obstacle(type, position, halfSize = 1) {
    const model = Object.create(type.prototype)
    Object.assign(model, {
        position,
        bbox: { min: [-halfSize, -halfSize, -halfSize], max: [halfSize, halfSize, halfSize] },
    })
    let previousBounds
    let geometry
    Object.defineProperty(model, 'collisionGeometry', {
        get() {
            if (previousBounds !== this.bbox) {
                previousBounds = this.bbox
                geometry = boxGeometry(this.bbox.min, this.bbox.max)
            }
            return geometry
        },
        configurable: true,
    })
    return model
}

function update(models, dt, pathFinding = new PathFinding()) {
    updateMovements(models, dt, null, {}, new Map(), pathFinding)
}

function isOutside(model, staticModel) {
    return sweepModels(model, model.position, model.position, staticModel) === null
}

test('starting layouts keep bases apart and provide nearby, scattered resources', () => {
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2])
    const layouts = []
    for (let seed = 1; seed <= 100; seed++) {
        let state = seed
        const random = () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0
            return state / 2 ** 32
        }
        const layout = createStartingLayout([-128, -128, 128, 128], 3, random)
        layouts.push(layout)
        assert.equal(layout.bases.length, 3)
        assert.equal(layout.resources.length, 19)
        for (const [index, base] of layout.bases.entries()) {
            assert.ok(Math.abs(base[0]) <= 110 && Math.abs(base[2]) <= 110)
            for (const other of layout.bases.slice(index + 1)) {
                assert.ok(distance(base, other) >= 80)
            }
            assert.ok(distance(base, layout.resources[index]) >= 9)
            assert.ok(distance(base, layout.resources[index]) <= 11)
        }
        for (const [index, resource] of layout.resources.entries()) {
            assert.ok(Math.abs(resource[0]) <= 120 && Math.abs(resource[2]) <= 120)
            assert.ok(layout.bases.every((base) => distance(resource, base) >= 8))
            assert.ok(layout.resources.slice(index + 1).every((other) =>
                distance(resource, other) >= 8
            ))
        }
    }
    assert.notDeepEqual(layouts[0], layouts[1])
    assert.throws(() => createStartingLayout([-128, -128, 128, 128], 2, () => 0.5),
        /Cannot find a valid starting position/)
})

test('replans an existing route when a building or resource appears', () => {
    for (const type of [BuildingModel, ResourceModel]) {
        const ship = mover([-5, 0, 0])
        ship.setPath([[5, 0, 0]])
        const block = obstacle(type, [0, 0, 0])
        const pathFinding = new PathFinding()
        for (let frame = 0; frame < 500 && ship.path.length; frame++) {
            update([ship, block], 0.05, pathFinding)
            assert.ok(isOutside(ship, block), `collision at ${ship.position}`)
        }
        assert.ok(Math.hypot(ship.position[0] - 5, ship.position[2]) < 1e-4)
        assert.equal(ship.path.length, 0)
    }
})

test('automatic path checks respect the configured refresh interval', () => {
    const ship = mover([-5, 0, 0])
    ship.setPath([[5, 0, 0]])
    const block = obstacle(BuildingModel, [0, 0, 0])
    let pathRequests = 0
    const pathFinding = {
        findPath() {
            pathRequests++
            return [[5, 0]]
        },
    }

    update([ship, block], 0, pathFinding)
    assert.equal(pathRequests, 1)
    ship.pathRetryTime = 0

    update([ship, block], 0.05, pathFinding)
    assert.equal(pathRequests, 1)
    update([ship, block], 0.05, pathFinding)
    update([ship, block], 0.05, pathFinding)
    update([ship, block], 0.05, pathFinding)
    assert.equal(pathRequests, 2)
})

test('a large step cannot tunnel through a static obstacle', () => {
    const ship = mover([-4, 0, 0])
    ship.setPath([[4, 0, 0]])
    const block = obstacle(BuildingModel, [0, 0, 0])
    update([ship, block], 1)
    assert.ok(isOutside(ship, block))
})

test('crossing units cannot tunnel through one another', () => {
    const first = mover([-3, 0, 0])
    const second = mover([0, 0, -3])
    first.setPath([[3, 0, 0]])
    second.setPath([[0, 0, 3]])
    const firstStart = [...first.position]
    const secondStart = [...second.position]
    update([first, second], 1)
    const x = firstStart[0] - secondStart[0]
    const z = firstStart[2] - secondStart[2]
    const dx = first.position[0] - firstStart[0] - second.position[0] + secondStart[0]
    const dz = first.position[2] - firstStart[2] - second.position[2] + secondStart[2]
    const squaredSpeed = dx * dx + dz * dz
    const time = squaredSpeed ? Math.max(0, Math.min(1, -(x * dx + z * dz) / squaredSpeed)) : 0
    assert.ok(Math.hypot(x + dx * time, z + dz * time) >= 0.68 - 1e-5)
})

test('overlapping movable ships are separated without requesting a traffic detour', () => {
    const first = mover([0, 0, 0])
    const second = mover([0.1, 0, 0])
    first.setPath([[5, 0, 0]])
    second.setPath([[-5, 0, 0]])
    first.trafficProgressPath = first.path
    second.trafficProgressPath = second.path
    first.trafficWaitTime = 2
    second.trafficWaitTime = 2
    const firstPath = first.path
    const secondPath = second.path
    const pathFinding = {
        findPath() {
            assert.fail('Overlapping ships should be pushed apart, not rerouted')
        },
    }

    update([first, second], 0, pathFinding)

    assert.equal(sweepModels(first, first.position, first.position, second), null)
    assert.equal(first.path, firstPath)
    assert.equal(second.path, secondPath)
})

test('opposing units navigate around each other and a building', () => {
    const first = mover([-6, 0, 0])
    const second = mover([6, 0, 0])
    const block = obstacle(BuildingModel, [0, 0, 0])
    first.setPath([[6, 0, 0]])
    second.setPath([[-6, 0, 0]])
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && (first.path.length || second.path.length); frame++) {
        update([first, second, block], 0.05, pathFinding)
        assert.ok(isOutside(first, block))
        assert.ok(isOutside(second, block))
        assert.ok(Math.hypot(first.position[0] - second.position[0],
            first.position[2] - second.position[2]) >= 0.68 - 1e-5)
    }
    assert.equal(first.path.length, 0, `first ${first.position} velocity ${first.movementVelocity} avoidance ${first.avoidanceAngle} target ${first.path[first.pathIndex]}; second ${second.position} velocity ${second.movementVelocity}`)
    assert.equal(second.path.length, 0, `second ${second.position} target ${second.path[second.pathIndex]}`)
    assert.ok(first.position[0] > 5.9)
    assert.ok(second.position[0] < -5.9)
})

test('ships approaching an intersection from four directions all get through', () => {
    const ships = [
        mover([-6, 0, 0]), mover([6, 0, 0]),
        mover([0, 0, -6]), mover([0, 0, 6]),
    ]
    const destinations = [[6, 0, 0], [-6, 0, 0], [0, 0, 6], [0, 0, -6]]
    for (let i = 0; i < ships.length; i++) ships[i].setPath([destinations[i]])
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && ships.some((ship) => ship.path.length); frame++) {
        update(ships, 0.05, pathFinding)
        for (let i = 0; i < ships.length; i++) {
            for (let j = i + 1; j < ships.length; j++) {
                assert.ok(Math.hypot(
                    ships[i].position[0] - ships[j].position[0],
                    ships[i].position[2] - ships[j].position[2]
                ) >= 0.68 - 1e-5)
            }
        }
    }
    for (let i = 0; i < ships.length; i++) {
        assert.equal(ships[i].path.length, 0, `ship ${i} at ${ships[i].position}`)
        assert.ok(Math.hypot(
            ships[i].position[0] - destinations[i][0],
            ships[i].position[2] - destinations[i][2]
        ) < 0.01)
    }
})

test('a group approaching a crowded crossing does not deadlock', () => {
    const ships = Array.from({ length: 8 }, (_, index) => {
        const angle = index * Math.PI / 4
        const ship = mover([7 * Math.cos(angle), 0, 7 * Math.sin(angle)])
        ship.setPath([[-7 * Math.cos(angle), 0, -7 * Math.sin(angle)]])
        return ship
    })
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1200 && ships.some((ship) => ship.path.length); frame++) {
        update(ships, 0.05, pathFinding)
    }
    for (let i = 0; i < ships.length; i++) {
        assert.equal(ships[i].path.length, 0, `ship ${i} at ${ships[i].position}`)
    }
})

test('ships can pass a stopped unit beside a building', () => {
    const parked = mover([0, 0, -1.7])
    const ships = [mover([-5, 0, -1.7]), mover([-6, 0, -1.7])]
    for (const ship of ships) ship.setPath([[5, 0, -1.7]])
    const block = obstacle(BuildingModel, [0, 0, 0])
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && ships.some((ship) => ship.path.length); frame++) {
        update([parked, ...ships, block], 0.05, pathFinding)
        for (const ship of ships) {
            assert.ok(isOutside(ship, block))
            assert.ok(Math.hypot(ship.position[0] - parked.position[0],
                ship.position[2] - parked.position[2]) >= 0.68 - 1e-5)
        }
    }
    for (const ship of ships) {
        assert.equal(ship.path.length, 0, `ship at ${ship.position}`)
    }
})

test('a ship finds another route when a stopped ship blocks a narrow passage', () => {
    const ship = mover([-5, 0, 0])
    ship.setPath([[5, 0, 0]])
    const parked = mover([0, 0, 0])
    const top = obstacle(BuildingModel, [0, 0, 1.65])
    const bottom = obstacle(BuildingModel, [0, 0, -1.65])
    top.bbox = bottom.bbox = { min: [-2, -1, -1], max: [2, 1, 1] }
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && ship.path.length; frame++) {
        update([ship, parked, top, bottom], 0.05, pathFinding)
        assert.ok(isOutside(ship, top))
        assert.ok(isOutside(ship, bottom))
        assert.ok(Math.hypot(ship.position[0] - parked.position[0],
            ship.position[2] - parked.position[2]) >= 0.68 - 1e-5)
    }
    assert.equal(ship.path.length, 0, `ship at ${ship.position} target ${ship.path[ship.pathIndex]}`)
    assert.ok(ship.position[0] > 4.99)
})

test('a ship can turn back out of a cul-de-sac before reaching its goal', () => {
    const ship = mover([0, 0, 0])
    ship.setPath([[0, 0, 5]])
    const top = obstacle(BuildingModel, [0, 0, 1.5])
    top.bbox = { min: [-2, -1, -0.3], max: [2, 1, 0.3] }
    const left = obstacle(BuildingModel, [-2, 0, -0.3])
    const right = obstacle(BuildingModel, [2, 0, -0.3])
    left.bbox = right.bbox = { min: [-0.3, -1, -1.5], max: [0.3, 1, 1.5] }
    const walls = [top, left, right]
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && ship.path.length; frame++) {
        update([ship, ...walls], 0.05, pathFinding)
        for (const wall of walls) assert.ok(isOutside(ship, wall))
    }
    assert.equal(ship.path.length, 0, `ship at ${ship.position} target ${ship.path[ship.pathIndex]}`)
    assert.ok(Math.hypot(ship.position[0], ship.position[2] - 5) < 0.01)
})

test('traffic detours preserve an active shuttle leg', () => {
    const ship = mover([-5, 0, 0])
    const parked = mover([0, 0, 0])
    const top = obstacle(BuildingModel, [0, 0, 1.65])
    const bottom = obstacle(BuildingModel, [0, 0, -1.65])
    top.bbox = bottom.bbox = { min: [-2, -1, -1], max: [2, 1, 1] }
    const resource = { releaseStation() {} }
    const paths = [[[5, 0, 0]], [[-5, 0, 0]], [[5, 0, 0]]]
    ship.setShuttlePaths(paths, resource, 0, [])
    const originalPath = ship.path
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 1000 && ship.shuttleLegIndex === 0; frame++) {
        update([ship, parked, top, bottom], 0.05, pathFinding)
        assert.ok(isOutside(ship, top) && isOutside(ship, bottom))
    }
    assert.equal(ship.shuttleLegIndex, 1)
    assert.notEqual(ship.shuttlePaths[0], originalPath)
    assert.ok(ship.position[0] > 4.99)
})

test('a nearby parked ship does not cancel a reachable destination', () => {
    const ship = mover([0.5, 0, 0.48])
    const parked = mover([0, 0, 0])
    ship.setPath([[1, 0, 0]])
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 300 && ship.path.length; frame++) {
        update([ship, parked], 0.05, pathFinding)
        assert.ok(Math.hypot(ship.position[0] - parked.position[0],
            ship.position[2] - parked.position[2]) >= 0.68 - 1e-5)
    }
    assert.equal(ship.path.length, 0)
    assert.ok(Math.hypot(ship.position[0] - 1, ship.position[2]) < 0.01,
        `ship stopped at ${ship.position}`)
})

test('a ship resumes its route after a nearby ship moves away', () => {
    const ship = mover([1.1, 0, 0])
    const parked = mover([1, 0, 0])
    ship.setPath([[1.5, 0, 0]])
    const pathFinding = new PathFinding()

    update([ship, parked], 0.05, pathFinding)
    assert.equal(ship.path.length, 1)

    parked.position[0] = 5
    for (let frame = 0; frame < 100 && ship.path.length; frame++) {
        update([ship, parked], 0.05, pathFinding)
    }

    assert.equal(ship.path.length, 0)
    assert.ok(Math.hypot(ship.position[0] - 1.5, ship.position[2]) < 0.01)
})

test('automatic flight accelerates and brakes smoothly on a clear route', () => {
    const ship = mover([0, 0, 0])
    ship.setPath([[10, 0, 0]])
    const positions = [[...ship.position]]
    const dt = 0.05
    for (let frame = 0; frame < 200 && ship.path.length; frame++) {
        update([ship], dt)
        positions.push([...ship.position])
    }
    assert.equal(ship.path.length, 0)
    const speeds = positions.slice(1).map((position, index) =>
        Math.hypot(position[0] - positions[index][0], position[2] - positions[index][2]) / dt
    )
    assert.ok(speeds[0] < ship.speed * 0.5, `starting speed ${speeds[0]}`)
    assert.ok(speeds.at(-1) < ship.speed * 0.5, `arrival speed ${speeds.at(-1)}`)
    for (let i = 1; i < speeds.length; i++) {
        assert.ok(Math.abs(speeds[i] - speeds[i - 1]) <= 0.9,
            `speed changed from ${speeds[i - 1]} to ${speeds[i]}`)
    }
})

test('changing course gradually redirects the ship velocity', () => {
    const ship = mover([0, 0, 0])
    ship.setPath([[10, 0, 0]])
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 20; frame++) update([ship], 0.05, pathFinding)
    ship.setPath([[ship.position[0], 0, 10]])
    for (let frame = 0; frame < 40; frame++) {
        const previous = [...ship.movementVelocity]
        update([ship], 0.05, pathFinding)
        assert.ok(Math.hypot(
            ship.movementVelocity[0] - previous[0],
            ship.movementVelocity[1] - previous[1]
        ) <= 0.51)
    }
    assert.ok(ship.position[2] > 1)
})

test('a ship keeps moving through visible waypoints around an obstacle', () => {
    const ship = mover([-5, 0, 0])
    const block = obstacle(BuildingModel, [0, 0, 0])
    const pathFinding = new PathFinding()
    const path = pathFinding.findPath(ship.position, [5, 0, 0], [block], ship.collisionRadius)
    assert.ok(path.length > 1)
    ship.setPath(path.map(([x, z]) => [x, 0, z]))
    let speedAfterTurn = 0
    for (let frame = 0; frame < 600 && ship.path.length; frame++) {
        const oldIndex = ship.pathIndex
        update([ship, block], 0.05, pathFinding)
        assert.ok(isOutside(ship, block))
        if (ship.pathIndex > oldIndex && ship.path.length) {
            speedAfterTurn = Math.hypot(...ship.movementVelocity)
        }
    }
    assert.equal(ship.path.length, 0)
    assert.ok(speedAfterTurn > 1, `speed at intermediate waypoint was ${speedAfterTurn}`)
})

test('a ship reaches its destination at typical frame rates', () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
        const ship = mover([0, 0, 0])
        ship.setPath([[10, 0, 0]])
        const pathFinding = new PathFinding()
        for (let time = 0; time < 12 && ship.path.length; time += dt) {
            update([ship], dt, pathFinding)
        }
        assert.equal(ship.path.length, 0, `not arrived at ${dt} seconds/frame: ${ship.position}`)
        assert.ok(Math.abs(ship.position[0] - 10) < 1e-4)
    }
})

test('blocked destination is retried when the obstacle disappears', () => {
    const ship = mover([-4, 0, 0])
    const block = obstacle(BuildingModel, [4, 0, 0])
    ship.setPath([[4, 0, 0]])
    const pathFinding = new PathFinding()
    const warnings = []
    const warn = console.warn
    console.warn = (message) => warnings.push(message)
    try {
        for (let frame = 0; frame < 60; frame++) {
            update([ship, block], 0.05, pathFinding)
            assert.ok(isOutside(ship, block))
        }
    } finally {
        console.warn = warn
    }
    assert.equal(warnings.length, 1)
    assert.ok(ship.path.length)
    for (let frame = 0; frame < 100 && ship.path.length; frame++) {
        update([ship], 0.05, pathFinding)
    }
    assert.equal(ship.path.length, 0)
    assert.ok(Math.abs(ship.position[0] - 4) < 1e-4)
})

test('pathfinding accepts safe endpoints near an obstacle even when their grid cell is blocked', () => {
    const block = obstacle(ResourceModel, [0, 0, 0])
    const pathFinding = new PathFinding()
    const start = [-1.4, 0, 0]
    const goal = [4, 0, 0]
    const path = pathFinding.findPath(start, goal, [block], 0.3)
    assert.ok(path)
    assert.deepEqual(path[path.length - 1], [4, 0])
})

test('pathfinding can route around a thin obstacle within one grid cell', () => {
    const block = obstacle(BuildingModel, [0, 0, 0], 0.02)
    const path = new PathFinding().findPath([-0.15, 0, 0], [0.15, 0, 0], [block])
    assert.ok(path)
    assert.ok(path.length > 1)
    assert.deepEqual(path[path.length - 1], [0.15, 0])
})

test('player flight is swept against obstacles and can fly above them', () => {
    const block = obstacle(BuildingModel, [0, 0, 0])
    const ship = mover([-4, 0, 0])
    ship.flightVelocity[0] = 10
    ship.updatePlayerFlight({}, 1, [block])
    assert.ok(ship.position[0] <= -1.35)
    assert.equal(ship.flightVelocity[0], 0)

    const highShip = mover([-4, 3, 0])
    highShip.flightVelocity[0] = 10
    highShip.updatePlayerFlight({}, 1, [block])
    assert.ok(highShip.position[0] > 0)
})

test('automatic and player-controlled ships fly through a geometric gap', () => {
    const upper = obstacle(BuildingModel, [0, 0, 0.65])
    const lower = obstacle(BuildingModel, [0, 0, -0.65])
    upper.bbox = lower.bbox = { min: [-1, -1, -0.3], max: [1, 1, 0.3] }
    const automatic = mover([-3, 0, 0], 0.1)
    automatic.collisionRadius = 2
    automatic.setPath([[3, 0, 0]])
    for (let frame = 0; frame < 300 && automatic.path.length; frame++) {
        update([automatic, upper, lower], 0.05)
    }
    assert.ok(automatic.position[0] > 2.99)
    const player = mover([-3, 0, 0], 0.1)
    player.collisionRadius = 2
    player.flightVelocity[0] = 10
    player.updatePlayerFlight({}, 1, [upper, lower])
    assert.ok(player.position[0] > 1.5)
})

test('parallel ships pass closely without using their formation radii as colliders', () => {
    const first = mover([-3, 0, 0], 0.05)
    const second = mover([-3, 0, 0.5], 0.05)
    first.collisionRadius = second.collisionRadius = 2
    first.setPath([[3, 0, 0]])
    second.setPath([[3, 0, 0.5]])
    for (let frame = 0; frame < 300 && (first.path.length || second.path.length); frame++) {
        update([first, second], 0.05)
    }
    assert.ok(first.position[0] > 2.99)
    assert.ok(second.position[0] > 2.99)
})

test('player cannot rotate collision geometry through an adjacent obstacle', () => {
    const ship = mover([0, 0, 0])
    ship.collisionGeometry = boxGeometry([-1, -0.1, -0.1], [1, 0.1, 0.1])
    const block = obstacle(BuildingModel, [0, 0, 0.8], 0.1)
    ship.turnPlayer(Math.PI / 2 / 0.0025, 0, [block])
    assert.equal(ship.rotationY, 0)
    assert.ok(isOutside(ship, block))
})

test('player flight collides with the ground without blocking upward movement', () => {
    const ship = mover([0, 1, 0])
    ship.flightVelocity[1] = -5
    ship.updatePlayerFlight({}, 1, [], 0)
    assert.equal(ship.position[1], 0)
    assert.equal(ship.flightVelocity[1], 0)

    ship.flightVelocity[1] = -5
    ship.updatePlayerFlight({}, 1, [], 0)
    assert.equal(ship.position[1], 0)
    assert.equal(ship.flightVelocity[1], 0)

    ship.flightVelocity[1] = 5
    ship.updatePlayerFlight({}, 1, [], 0)
    assert.ok(ship.position[1] > 0)
})

test('player flight slides along a building instead of stopping completely', () => {
    const block = obstacle(BuildingModel, [0, 0, 0])
    const ship = mover([-2, 0, -0.5])
    ship.flightVelocity[0] = 5
    ship.flightVelocity[2] = 2
    ship.updatePlayerFlight({}, 0.5, [block])
    assert.ok(ship.position[0] <= -1.35)
    assert.ok(ship.position[2] > -0.5)
    assert.equal(ship.flightVelocity[0], 0)
    assert.ok(ship.flightVelocity[2] > 0)
})

test('attack orders keep the target building as a navigation obstacle', () => {
    const ship = mover([-5, 0, 0])
    setUnitType(ship, 'battle')
    ship.group = 'player'
    const target = obstacle(BuildingModel, [0, 0, 0])
    Object.assign(target, { group: 'enemy', health: 100, collisionRadius: Math.SQRT2 })
    let command
    installCommands({
        canvas: { addEventListener: (name, handler) => { if (name === 'contextmenu') command = handler } },
        models: [ship, target],
        getSelectedModels: () => [ship],
        intersect: { models: [ship, target], get: () => ({ model: target }) },
        projection: null,
        camera: { getViewMatrix: () => null },
        pathFinding: new PathFinding(),
        getCanvasPixel: () => [0, 0],
        getGroundPoint: () => null,
        playerGroup: 'player',
    })
    command({ preventDefault() {} })
    assert.equal(ship.attackTarget, target)
    assert.ok(ship.path.length)
    let start = ship.position
    for (const point of ship.path) {
        assert.equal(firstObstacleHit(
            [start[0], start[2]], [point[0], point[2]],
            [target], ship.collisionRadius, 0.05
        ), null)
        start = point
    }
})

test('resource shuttle routes avoid both its resource and its center', () => {
    const ship = mover([-5, 0, 5])
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.stations = [{ index: 0, direction: [-1, 0], owner: null }]
    const center = obstacle(BuildingModel, [5, 0, 0])
    const shuttle = createResourceShuttle(ship, resource, center, new PathFinding(), [resource, center])
    assert.ok(shuttle)
    ship.shuttlePaths = shuttle.shuttlePaths
    ship.shuttleLegIndex = 0
    ship.path = shuttle.shuttlePaths[0]
    const pathFinding = new PathFinding()
    for (let frame = 0; frame < 500 && ship.shuttleLegIndex === 0; frame++) {
        update([ship, resource, center], 0.05, pathFinding)
        assert.ok(isOutside(ship, resource))
        assert.ok(isOutside(ship, center))
    }
    assert.equal(ship.shuttleLegIndex, 1)
})

test('a mining ship gathers, delivers and repeats its shuttle', async () => {
    const ship = mover([-5, 0, 5])
    setUnitType(ship, 'ship')
    ship.group = 'player'
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.stations = [{ index: 0, direction: [-1, 0], owner: null }]
    resource.gather = async () => ({ steel: 5 })
    const center = obstacle(CenterModel, [5, 0, 0])
    center.group = 'player'
    const stats = { steel: 0 }
    const pathFinding = new PathFinding()
    const shuttle = createResourceShuttle(ship, resource, center, pathFinding, [resource, center])
    assert.ok(shuttle)
    assert.ok(resource.reserveStation(ship, shuttle.stationIndex))
    ship.setShuttlePaths(shuttle.shuttlePaths, resource, shuttle.stationIndex, [resource, center])
    for (let frame = 0; frame < 1000 && stats.steel === 0; frame++) {
        updateMovements([ship, resource, center], 0.05, center, stats, new Map(), pathFinding)
        await Promise.resolve()
        assert.ok(isOutside(ship, resource))
        assert.ok(isOutside(ship, center))
    }
    assert.equal(stats.steel, 5)
    assert.equal(ship.shuttleLegIndex, 2)
    assert.equal(resource.stations[0].owner, ship)
    ship.setPath([])
    assert.equal(resource.stations[0].owner, null)
})

test('multiple mining ships repeatedly share routes without getting stuck', async () => {
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.stations = Array.from({ length: 8 }, (_, index) => ({
        index, direction: [Math.cos(index * Math.PI / 4), Math.sin(index * Math.PI / 4)], owner: null,
    }))
    resource.gather = async () => ({ steel: 1 })
    const center = obstacle(CenterModel, [8, 0, 0])
    center.group = 'player'
    const ships = [mover([3, 0, 3]), mover([4, 0, 3]), mover([5, 0, 3])]
    const pathFinding = new PathFinding()
    const reservedStations = new Set()
    const reservedResourcePoints = []
    const reservedCenterPoints = []
    for (const ship of ships) {
        ship.group = 'player'
        setUnitType(ship, 'ship')
        const shuttle = createResourceShuttle(ship, resource, center, pathFinding, [resource, center], {
            reservedStations, reservedResourcePoints, reservedCenterPoints,
            candidateOffsets: [0, -0.8, 0.8, -1.6, 1.6, -2.4, 2.4],
            slotSpacing: 0.76,
        })
        assert.ok(shuttle)
        assert.ok(resource.reserveStation(ship, shuttle.stationIndex))
        reservedStations.add(shuttle.stationIndex)
        reservedResourcePoints.push(shuttle.resourcePoint)
        reservedCenterPoints.push(shuttle.centerPoint)
        ship.setShuttlePaths(shuttle.shuttlePaths, resource, shuttle.stationIndex, [resource, center])
    }
    const deliveries = new Map(ships.map((ship) => [ship, 0]))
    for (const ship of ships) {
        const gather = ship.gatherResources
        ship.gatherResources = function () {
            deliveries.set(this, deliveries.get(this) + 1)
            gather.call(this)
        }
    }
    const stats = { steel: 0 }
    for (let frame = 0; frame < 1600 && [...deliveries.values()].some((count) => count < 3); frame++) {
        updateMovements([...ships, resource, center], 0.05, center, stats, new Map(), pathFinding)
        await Promise.resolve()
    }
    for (const ship of ships) {
        assert.ok(deliveries.get(ship) >= 3, `ship at ${ship.position} made ${deliveries.get(ship)} trips`)
    }
})

test('bot mining routes include its own endpoints and other buildings', () => {
    const ship = mover([-5, 0, 5])
    setUnitType(ship, 'ship')
    ship.group = 'bot'
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.group = 'bot'
    resource.stations = [{ index: 0, direction: [-1, 0], owner: null }]
    const center = obstacle(CenterModel, [6, 0, 0])
    center.group = 'bot'
    const building = obstacle(BuildingModel, [3, 0, 0], 0.6)
    const obstacles = [resource, center, building]
    const bot = new BotAI('bot', [ship], 'player')
    bot.dispatchMiningShips(0, [ship, ...obstacles], new PathFinding())
    assert.ok(ship.shuttlePaths)
    for (let leg = 0; leg < ship.shuttlePaths.length; leg++) {
        let start = leg === 0 ? ship.position :
            ship.shuttlePaths[leg - 1][ship.shuttlePaths[leg - 1].length - 1]
        for (const point of ship.shuttlePaths[leg]) {
            assert.equal(firstObstacleHit(
                [start[0], start[2]], [point[0], point[2]],
                obstacles, ship.collisionRadius, 0.05
            ), null)
            start = point
        }
    }
})

test('a bot mines the nearest neutral resource and can produce miners', () => {
    const ship = mover([-3, 0, 0])
    setUnitType(ship, 'ship')
    ship.group = 'bot'
    const center = obstacle(CenterModel, [0, 0, 0])
    center.group = 'bot'
    const near = obstacle(ResourceModel, [8, 0, 0], 0.3)
    const far = obstacle(ResourceModel, [20, 0, 0], 0.3)
    for (const resource of [near, far]) {
        resource.stations = Array.from({ length: 8 }, (_, index) => ({
            index, direction: [Math.cos(index * Math.PI / 4), Math.sin(index * Math.PI / 4)],
            owner: null,
        }))
    }
    const bot = new BotAI('bot', [center, ship], 'player')
    const models = [ship, center, far, near]
    bot.dispatchMiningShips(0, models, new PathFinding())
    assert.equal(ship.resourceModel, near)
    assert.ok(ship.shuttlePaths)
    assert.equal(bot.getNextProductionType(models), 'ship')
})

test('unit production costs are paid atomically from the owner storage', () => {
    const storage = { steel: 40, hydrogen: 9 }
    assert.equal(trySpendResources(storage, unitTypes.battle.defines.buildCost), false)
    assert.deepEqual(storage, { steel: 40, hydrogen: 9 })

    assert.equal(trySpendResources(storage, unitTypes.ship.defines.buildCost), true)
    assert.deepEqual(storage, { steel: 20, hydrogen: 4 })
})

test('engine.addModel charges the matching player or bot resource storage', async () => {
    const player = new Player('player')
    const bot = new BotAI('bot', [], player.name)
    const engine = Object.create(Engine.prototype)
    Object.assign(engine, {
        player,
        botAIs: [bot],
        botAIsByGroup: new Map([[bot.group, bot]]),
        models: [],
        modelsToSelect: [],
        botModels: [],
        constModels: [],
        settings: { productionMessage: '' },
    })
    assert.equal(player.resources.storage.steel, 100)
    assert.equal(player.resources.storage.hydrogen, 100)

    const freeStartingShip = setUnitType(Object.create(MovableModel.prototype), 'ship')
    freeStartingShip.group = player.name
    assert.equal(
        await engine.addModel(freeStartingShip, { chargeResources: false }),
        freeStartingShip
    )
    assert.equal(player.resources.storage.steel, 100)
    assert.equal(player.resources.storage.hydrogen, 100)

    Object.assign(player.resources.storage, { steel: 60, hydrogen: 15 })
    const playerShip = setUnitType(Object.create(MovableModel.prototype), 'ship')
    playerShip.group = player.name
    await engine.addModel(playerShip)
    assert.equal(player.resources.storage.steel, 40)
    assert.equal(player.resources.storage.hydrogen, 10)

    const playerBattle = setUnitType(Object.create(MovableModel.prototype), 'battle')
    playerBattle.group = player.name
    assert.equal(await engine.addModel(playerBattle), playerBattle)
    assert.equal(player.resources.storage.steel, 0)
    assert.equal(player.resources.storage.hydrogen, 0)

    Object.assign(player.resources.storage, { steel: 20, hydrogen: 5 })
    const playerSpy = setUnitType(Object.create(MovableModel.prototype), 'spy')
    playerSpy.group = player.name
    assert.equal(await engine.addModel(playerSpy), playerSpy)
    assert.equal(player.resources.storage.steel, 0)
    assert.equal(player.resources.storage.hydrogen, 0)

    const unaffordableShip = setUnitType(Object.create(MovableModel.prototype), 'ship')
    unaffordableShip.group = player.name
    assert.equal(await engine.addModel(unaffordableShip), null)
    assert.equal(engine.models.includes(unaffordableShip), false)
    assert.match(engine.settings.productionMessage, /Brak surowców/)

    Object.assign(bot.resources.storage, { steel: 40, hydrogen: 10 })
    const botBattle = setUnitType(Object.create(MovableModel.prototype), 'battle')
    botBattle.group = bot.group
    assert.equal(await engine.addModel(botBattle), botBattle)
    assert.equal(bot.resources.storage.steel, 0)
    assert.equal(bot.resources.storage.hydrogen, 0)
})

test('bot scouts hostile ships and sends battle ships toward their last known location', () => {
    const battle = mover([-8, 0, 0])
    setUnitType(battle, 'battle')
    battle.group = 'bot'
    const scout = mover([0, 0, 0])
    scout.group = 'bot'
    const enemy = mover([2, 0, 0])
    setUnitType(enemy, 'battle')
    enemy.group = 'other-bot'
    enemy.health = 100

    const bot = new BotAI('bot', [battle, scout], 'player')
    const worldModels = [battle, scout, enemy]
    const pathFinding = new PathFinding()

    bot.update(0, worldModels, pathFinding)
    assert.deepEqual(bot.knownEnemyLocations.get(enemy).position, [2, 0, 0])
    assert.ok(battle.path.length > 0)
    assert.equal(battle.path[battle.path.length - 1][0], 2)

    enemy.position = [8, 0, 0]
    bot.update(1000, worldModels, pathFinding)
    assert.deepEqual(bot.knownEnemyLocations.get(enemy).position, [2, 0, 0])

    enemy.position = [-6, 0, 0]
    const shots = bot.update(2000, worldModels, pathFinding)
    assert.deepEqual(shots.map(({ target }) => target), [enemy])
    assert.deepEqual(bot.knownEnemyLocations.get(enemy).position, [-6, 0, 0])
})

test('bot balances mining and battle production using observed threats', async () => {
    const miner = mover([-5, 0, 5])
    setUnitType(miner, 'ship')
    miner.group = 'bot'
    const secondMiner = mover([-6, 0, 5])
    setUnitType(secondMiner, 'ship')
    secondMiner.group = 'bot'
    const botBattle = mover([-7, 0, 5])
    setUnitType(botBattle, 'battle')
    botBattle.group = 'bot'
    const enemyBattles = [0, 1].map((index) => {
        const battle = mover([index, 0, 0])
        setUnitType(battle, 'battle')
        battle.group = index === 0 ? 'player' : 'other-bot'
        battle.health = 100
        return battle
    })
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.group = 'bot'
    resource.stations = Array.from({ length: 8 }, () => ({}))
    const center = obstacle(CenterModel, [10, 0, 0])
    center.group = 'bot'
    const bot = new BotAI('bot', [miner, botBattle], 'player')
    Object.assign(bot.resources.storage, { steel: 100, hydrogen: 30 })
    const worldModels = [miner, botBattle, resource, center, ...enemyBattles]

    assert.equal(bot.getNextProductionType(worldModels), 'ship')
    let requestedType
    bot.updateProduction(0, worldModels, (type, group) => {
        requestedType = [type, group]
    })
    await bot.productionPromise
    assert.deepEqual(requestedType, ['ship', 'bot'])

    bot.addEntity(secondMiner)
    worldModels.push(secondMiner)
    assert.equal(bot.getNextProductionType(worldModels), 'battle')

    const secondBotBattle = mover([-8, 0, 5])
    setUnitType(secondBotBattle, 'battle')
    secondBotBattle.group = 'bot'
    bot.addEntity(secondBotBattle)
    worldModels.push(secondBotBattle)
    assert.equal(bot.getNextProductionType(worldModels), 'battle')

    bot.recordEnemySightings(1000, worldModels)
    bot.knownEnemyLocations.set(enemyBattles[0], {
        target: enemyBattles[0], position: [...enemyBattles[0].position], lastSeen: 1000,
    })
    bot.knownEnemyLocations.set(enemyBattles[1], {
        target: enemyBattles[1], position: [...enemyBattles[1].position], lastSeen: 1000,
    })
    assert.equal(bot.getNextProductionType(worldModels), 'battle')
    const thirdBotBattle = mover([-9, 0, 5])
    setUnitType(thirdBotBattle, 'battle')
    thirdBotBattle.group = 'bot'
    bot.addEntity(thirdBotBattle)
    worldModels.push(thirdBotBattle)
    assert.equal(bot.getNextProductionType(worldModels), 'ship')

    Object.assign(bot.resources.storage, { steel: 0, hydrogen: 0 })
    let built = false
    bot.updateProduction(4000, worldModels, () => { built = true })
    assert.equal(built, false)
    assert.equal(bot.productionPromise, null)
})

test('strong bots patrol the map without knowing hidden enemy positions', () => {
    const center = obstacle(CenterModel, [-5, 0, -5], 0.5)
    center.group = 'bot'
    const battles = [[-4, 0, -4], [-6, 0, -4], [-4, 0, -6]].map((position) => {
        const ship = mover(position)
        setUnitType(ship, 'battle')
        ship.group = 'bot'
        return ship
    })
    const enemy = mover([6, 0, 6])
    enemy.group = 'player'
    enemy.health = 100
    const bot = new BotAI('bot', [center, ...battles], 'player')
    const models = [center, ...battles, enemy]
    const pathFinding = new PathFinding()
    const bounds = [[-10, 10], [-10, 10]]
    bot.update(0, models, pathFinding, null, bounds)
    assert.equal(bot.knownEnemyLocations.size, 0)
    assert.ok(battles.every((ship) => ship.path.length > 0))
    assert.ok(battles.every((ship) => {
        const destination = ship.path.at(-1)
        return destination[0] !== enemy.position[0] || destination[2] !== enemy.position[2]
    }))
    for (let frame = 1; frame <= 1600 && !bot.knownEnemyLocations.has(enemy); frame++) {
        update(models, 0.05, pathFinding)
        bot.update(frame * 50, models, pathFinding, null, bounds)
    }
    assert.ok(bot.knownEnemyLocations.has(enemy), JSON.stringify(battles.map((ship) => ({
        position: ship.position,
        path: ship.path,
        index: bot.patrolIndexByShip.get(ship),
    }))))
})

test('weak bots do not start a search and abandoned sightings are forgotten', () => {
    const center = obstacle(CenterModel, [-5, 0, -5], 0.5)
    center.group = 'bot'
    const battle = mover([0, 0, 0])
    setUnitType(battle, 'battle')
    battle.group = 'bot'
    const enemy = mover([2, 0, 0])
    enemy.group = 'player'
    enemy.health = 100
    const bot = new BotAI('bot', [center, battle], 'player')
    const models = [center, battle, enemy]
    bot.update(0, models, new PathFinding(), null, [[-10, 10], [-10, 10]])
    assert.ok(bot.knownEnemyLocations.has(enemy))
    enemy.position = [9, 0, 9]
    battle.position = [2, 0, 0]
    bot.update(1000, models, new PathFinding(), null, [[-10, 10], [-10, 10]])
    assert.equal(bot.knownEnemyLocations.size, 0)
    assert.equal(battle.path.length, 0)
})

test('production ignores unseen fleets and adapts to observed threats and mining capacity', () => {
    const center = obstacle(CenterModel, [0, 0, 0])
    center.group = 'bot'
    const resource = obstacle(ResourceModel, [4, 0, 0])
    resource.group = 'bot'
    resource.stations = [{}, {}, {}]
    const miners = Array.from({ length: 3 }, (_, index) => {
        const ship = mover([index, 0, -4])
        setUnitType(ship, 'ship')
        ship.group = 'bot'
        return ship
    })
    const battles = Array.from({ length: 3 }, (_, index) => {
        const ship = mover([index, 0, -8])
        setUnitType(ship, 'battle')
        ship.group = 'bot'
        return ship
    })
    const enemies = Array.from({ length: 5 }, (_, index) => {
        const ship = mover([30 + index, 0, 30])
        setUnitType(ship, 'battle')
        ship.group = 'player'
        ship.health = 100
        return ship
    })
    const bot = new BotAI('bot', [center, ...miners, ...battles], 'player')
    const models = [center, resource, ...miners, ...battles, ...enemies]
    assert.equal(bot.getNextProductionType(models), null)
    for (const enemy of enemies) {
        bot.knownEnemyLocations.set(enemy, {
            target: enemy, position: [...enemy.position], lastSeen: 0,
        })
    }
    assert.equal(bot.getNextProductionType(models), 'battle')
    models.splice(models.indexOf(miners[0]), 1)
    models.splice(models.indexOf(miners[1]), 1)
    models.splice(models.indexOf(miners[2]), 1)
    assert.equal(bot.getNextProductionType(models), 'ship')
    resource.stations = []
    assert.equal(bot.getNextProductionType(models), 'battle')
    models.splice(models.indexOf(center), 1)
    assert.equal(bot.getNextProductionType(models), null)
})

test('a bot reinvests mined resources into additional miners and battle ships', async () => {
    const resource = obstacle(ResourceModel, [0, 0, 0])
    resource.group = 'bot'
    resource.stations = Array.from({ length: 8 }, (_, index) => ({
        index, direction: [Math.cos(index * Math.PI / 4), Math.sin(index * Math.PI / 4)], owner: null,
    }))
    resource.gather = async () => ({ steel: 5, hydrogen: 2 })
    const center = obstacle(CenterModel, [8, 0, 0])
    center.group = 'bot'
    const miner = mover([4, 0, 4])
    setUnitType(miner, 'ship')
    miner.group = 'bot'
    const bot = new BotAI('bot', [center, miner], 'player')
    const models = [center, resource, miner]
    const bots = new Map([['bot', bot]])
    const pathFinding = new PathFinding()
    const build = (type) => {
        assert.ok(trySpendResources(bot.resources.storage, unitTypes[type].defines.buildCost))
        const ship = mover([10 + bot.ships.length, 0, 4])
        setUnitType(ship, type)
        ship.group = 'bot'
        models.push(ship)
        bot.addEntity(ship)
        return ship
    }

    for (let frame = 0; frame < 3000; frame++) {
        bot.update(frame * 50, models, pathFinding, build)
        updateMovements(models, 0.05, { group: 'player' }, {}, bots, pathFinding)
        await Promise.resolve()
        if (bot.ships.filter((ship) => ship.defines.unitType === 'ship').length >= 2 &&
            bot.ships.some((ship) => ship.defines.canAttack === true)) break
    }
    assert.ok(bot.ships.filter((ship) => ship.defines.unitType === 'ship').length >= 2)
    assert.ok(bot.ships.some((ship) => ship.defines.canAttack === true))
    assert.ok(bot.ships.some((ship) =>
        ship.defines.unitType === 'ship' && ship.shuttlePaths
    ))
})

test('projectiles damage the first enemy hit, not the intended target or allies', () => {
    const shooter = mover([0, 0, 0])
    shooter.group = 'player'
    const ally = mover([1, 0, 0])
    ally.group = 'player'
    ally.health = 100
    const blocker = mover([2, 0, 0])
    blocker.group = 'bot'
    blocker.health = 100
    blocker.damageable = true
    const target = mover([4, 0, 0])
    target.group = 'bot'
    target.health = 100
    const projectile = createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ])
    const projectiles = [projectile]
    const models = [shooter, ally, target, blocker]
    updateProjectiles(projectiles, models, new Map(), 1, (shot, hit) => {
        assert.equal(shot, projectile)
        hit.takeDamage(shot.damage)
    })
    assert.equal(projectiles.length, 0)
    assert.equal(ally.health, 100)
    assert.equal(blocker.health, 75)
    assert.equal(target.health, 100)
})

test('a projectile can fly through a gap inside a model bounding box', () => {
    const shooter = mover([0, 0, 0])
    shooter.group = 'player'
    const target = mover([4, 0, 0])
    target.group = 'bot'
    target.health = 100
    target.collisionRadius = 2
    const geometry = boxGeometry([-0.2, -0.5, -0.2], [0.2, 0.5, 0.2])
    target.collisionGeometry = {
        position: [
            ...geometry.position.map((value, index) => index % 3 === 2 ? value - 0.7 : value),
            ...geometry.position.map((value, index) => index % 3 === 2 ? value + 0.7 : value),
        ],
        indices: [...geometry.indices, ...geometry.indices.map((index) => index + 8)],
    }
    const projectiles = [createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ])]
    updateProjectiles(projectiles, [target], new Map(), 0.5, () => assert.fail('The shot passes through the gap'))
    assert.equal(projectiles.length, 1)
    assert.ok(projectiles[0].position[0] > target.position[0])
})

test('a fast ship can dodge a shot and shots do not home on their target', () => {
    const shooter = mover([0, 0, 0])
    shooter.group = 'player'
    const target = mover([4, 0, 0])
    target.group = 'bot'
    target.health = 100
    const projectiles = [createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ])]
    const previous = new Map([[target, [...target.position]]])
    target.position = [4, 0, 4]
    updateProjectiles(projectiles, [shooter, target], previous, 0.5, () => {
        assert.fail('A ship that leaves the trajectory should not be hit')
    })
    assert.equal(target.health, 100)
    assert.equal(projectiles.length, 1)
    assert.equal(projectiles[0].position[2], 0)
    updateProjectiles(projectiles, [shooter], new Map(), 4, () => assert.fail('No target remains'))
    assert.equal(projectiles.length, 0)
})

test('shots remain active after their shooter or original target is removed', () => {
    const shooter = mover([0, 0, 0])
    shooter.group = 'player'
    const target = mover([6, 0, 0])
    target.group = 'bot'
    const other = mover([4, 0, 0])
    other.group = 'bot'
    other.health = 100
    const projectiles = [createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ])]
    let hit
    updateProjectiles(projectiles, [other], new Map(), 1, (_, model) => {
        hit = model
    })
    assert.equal(hit, other)
    assert.equal(projectiles.length, 0)
})

test('projectiles detect fast crossing ships and collisions with building bounds', () => {
    const shooter = mover([0, 0, 0])
    shooter.group = 'player'
    const target = mover([6, 0, 0])
    target.group = 'bot'
    target.health = 100
    const crossing = mover([3, 0, 2])
    crossing.group = 'bot'
    crossing.health = 100
    const previous = new Map([[crossing, [3, 0, -2]]])
    const projectiles = [createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ])]
    let hit
    updateProjectiles(projectiles, [shooter, target, crossing], previous, 0.5, (_, model) => {
        hit = model
    })
    assert.equal(hit, crossing)

    const building = obstacle(BuildingModel, [3, 0, 0], 0.5)
    building.group = 'bot'
    building.health = 100
    projectiles.push(createProjectile(shooter, target, [
        shooter.position[0], shooter.position[1] + 0.12, shooter.position[2],
    ]))
    updateProjectiles(projectiles, [shooter, building, target], new Map(), 0.5, (_, model) => {
        hit = model
    })
    assert.equal(hit, building)
})
