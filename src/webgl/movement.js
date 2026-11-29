import MovableModel, { createPathfindingObstacle } from './model/game/movableModel.js'
import CenterModel from './model/game/centerModel.js'
import { firstObstacleHit, getStaticObstacles } from './collision.js'

function assignMovementPriorities(states) {
    for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
            const first = states[i]
            const second = states[j]
            if (Math.hypot(...first.velocity) < 1e-8 ||
                Math.hypot(...second.velocity) < 1e-8) continue
            const x = second.position[0] - first.position[0]
            const z = second.position[2] - first.position[2]
            const vx = second.velocity[0] - first.velocity[0]
            const vz = second.velocity[1] - first.velocity[1]
            const speedSquared = vx * vx + vz * vz
            if (speedSquared < 1e-8) continue
            const time = Math.max(0, Math.min(1, -(x * vx + z * vz) / speedSquared))
            if (time > 0 && Math.hypot(x + vx * time, z + vz * time) <
                first.radius + second.radius + 0.08) {
                second.yielding = true
            }
        }
    }
}

function movementsCollide(first, firstEnd, second, secondEnd) {
    const x = first.position[0] - second.position[0]
    const z = first.position[2] - second.position[2]
    const dx = firstEnd[0] - first.position[0] - (secondEnd[0] - second.position[0])
    const dz = firstEnd[2] - first.position[2] - (secondEnd[2] - second.position[2])
    const radius = first.radius + second.radius + 0.08
    const distanceSquared = x * x + z * z
    const relativeMotion = x * dx + z * dz
    if (distanceSquared < radius * radius && relativeMotion >= 0) return false
    const speedSquared = dx * dx + dz * dz
    const time = speedSquared > 1e-10
        ? Math.max(0, Math.min(1, -relativeMotion / speedSquared))
        : 0
    return Math.hypot(x + dx * time, z + dz * time) < radius
}

function resolveMovementCollisions(states, plans) {
    const stop = (index) => {
        if (!plans[index]) return false
        const moved = plans[index].position[0] !== states[index].position[0] ||
            plans[index].position[2] !== states[index].position[2]
        plans[index].position = [...states[index].position]
        plans[index].reachedTarget = false
        return moved
    }

    for (let iteration = 0; iteration < states.length; iteration++) {
        let changed = false
        for (let i = 0; i < states.length; i++) {
            for (let j = i + 1; j < states.length; j++) {
                const firstEnd = plans[i]?.position || states[i].position
                const secondEnd = plans[j]?.position || states[j].position
                if (!movementsCollide(states[i], firstEnd, states[j], secondEnd)) continue
                changed = stop(j) || changed
                if (movementsCollide(states[i], firstEnd, states[j], states[j].position)) {
                    changed = stop(i) || changed
                }
            }
        }
        if (!changed) break
    }
}

function replacePath(model, path, destination) {
    model.path = path.map(([x, z]) => [x, destination[1], z])
    model.pathIndex = 0
    if (model.shuttlePaths) model.shuttlePaths[model.shuttleLegIndex] = model.path
}

function updateBlockedPath(model, obstacles, pathFinding, deltaTime) {
    if (model.isPlayerControlled || model.isGathering ||
        model.pathIndex >= model.path.length) return

    let start = [model.position[0], model.position[2]]
    let blocked = false
    for (let index = model.pathIndex; index < model.path.length; index++) {
        const point = model.path[index]
        const end = [point[0], point[2]]
        if (firstObstacleHit(start, end, obstacles, model.collisionRadius, 0.05)) {
            blocked = true
            break
        }
        start = end
    }
    if (!blocked) {
        model.pathRetryTime = 0
        model.pathBlockedWarning = false
        return
    }

    model.pathRetryTime -= deltaTime
    if (model.pathRetryTime > 0) return
    model.pathRetryTime = 0.5
    const destination = model.path[model.path.length - 1]
    const path = pathFinding.findPath(model.position, destination, obstacles, model.collisionRadius)
    if (!path) {
        if (!model.pathBlockedWarning) {
            console.warn('Cannot replan a movable model path around static obstacles.')
            model.pathBlockedWarning = true
        }
        return
    }
    replacePath(model, path, destination)
    model.pathBlockedWarning = false
}

function updateTrafficPath(model, movableModels, obstacles, pathFinding, deltaTime) {
    if (model.isPlayerControlled || model.isGathering ||
        model.pathIndex >= model.path.length) {
        model.trafficProgressPath = null
        return
    }

    let remaining = 0
    let previous = model.position
    for (let index = model.pathIndex; index < model.path.length; index++) {
        const point = model.path[index]
        remaining += Math.hypot(point[0] - previous[0], point[2] - previous[2])
        previous = point
    }
    if (model.trafficProgressPath !== model.path) {
        model.trafficProgressPath = model.path
        model.trafficBestDistance = remaining
        model.trafficWaitTime = 0
    } else if (model.trafficBestDistance - remaining >= 0.15) {
        model.trafficBestDistance = remaining
        model.trafficWaitTime = 0
    } else {
        model.trafficWaitTime += deltaTime
    }
    if (model.trafficWaitTime < 2) return
    model.trafficWaitTime = 0

    const nearbyModels = movableModels.filter((other) =>
        other !== model && Math.hypot(
            other.position[0] - model.position[0],
            other.position[2] - model.position[2]
        ) <= model.speed * 2 + model.collisionRadius + other.collisionRadius
    )
    if (nearbyModels.length === 0) return
    const destination = model.path[model.path.length - 1]
    const path = pathFinding.findPath(
        model.position,
        destination,
        [...obstacles, ...nearbyModels.map(createPathfindingObstacle)],
        model.collisionRadius
    )
    if (path) replacePath(model, path, destination)
}

export default function updateMovements(
    models,
    deltaTime,
    centerModel,
    rootStats,
    botAIsByGroup,
    pathFinding
) {
    const movableModels = models.filter((model) => model instanceof MovableModel)
    const obstacles = getStaticObstacles(models)
    for (const model of movableModels) {
        if (model.shuttleTargets?.some((target) => !models.includes(target))) {
            model.setPath([])
        }
        updateBlockedPath(model, obstacles, pathFinding, deltaTime)
        updateTrafficPath(model, movableModels, obstacles, pathFinding, deltaTime)
    }
    const movementStates = movableModels.map((model, index) =>
        model.getMovementState(index)
    )
    assignMovementPriorities(movementStates)
    const movementPlans = movementStates.map((state) =>
        state.model.getMovementPlan(deltaTime, movementStates, state, obstacles)
    )
    resolveMovementCollisions(movementStates, movementPlans)
    for (let i = 0; i < movementPlans.length; i++) {
        const plan = movementPlans[i]
        if (!plan) continue
        const state = movementStates[i]
        const hit = firstObstacleHit(
            [state.position[0], state.position[2]],
            [plan.position[0], plan.position[2]],
            obstacles,
            state.radius,
            0.05
        )
        if (hit) {
            const fraction = Math.max(0, hit.time - 1e-6)
            plan.position[0] = state.position[0] + (plan.position[0] - state.position[0]) * fraction
            plan.position[2] = state.position[2] + (plan.position[2] - state.position[2]) * fraction
            plan.reachedTarget = false
        }
    }
    resolveMovementCollisions(movementStates, movementPlans)
    for (let i = 0; i < movementStates.length; i++) {
        const model = movementStates[i].model
        const completedLeg = model.applyMovementPlan(
            movementPlans[i],
            deltaTime
        )
        if (completedLeg === 1) {
            const resources = model.takeGatheredResources()
            if (!resources) continue

            const deliveryCenter = model.group === centerModel.group
                ? centerModel
                : models.find((candidate) =>
                    candidate instanceof CenterModel &&
                    candidate.group === model.group
                )
            const recipientStats = model.group === centerModel.group
                ? rootStats
                : botAIsByGroup.get(model.group)?.resources.storage
            if (!deliveryCenter || !recipientStats) {
                console.warn(`Cannot deposit gathered resources for group "${model.group}".`)
                continue
            }
            deliveryCenter.receiveResources(resources, recipientStats)
        }
    }
}
