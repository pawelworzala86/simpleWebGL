import MovableModel, { createPathfindingObstacle } from './model/game/movableModel.js'
import CenterModel from './model/game/centerModel.js'
import { firstModelHit, getStaticObstacles } from './collision.js'
import { sweepModels } from './collisionGeometry.js'

function assignMovementPriorities(states) {
    for (let i = 0; i < states.length; i++) {
        for (let j = i + 1; j < states.length; j++) {
            const first = states[i]
            const second = states[j]
            if (Math.hypot(...first.velocity) < 1e-8 ||
                Math.hypot(...second.velocity) < 1e-8) continue
            const hit = sweepModels(first.model, first.position,
                [first.position[0] + first.velocity[0], first.position[1], first.position[2] + first.velocity[1]],
                second.model, second.position,
                [second.position[0] + second.velocity[0], second.position[1], second.position[2] + second.velocity[1]]
            )
            if (hit && hit.time > 0) {
                second.yielding = true
            }
        }
    }
}

function movementsCollide(first, firstEnd, second, secondEnd) {
    return sweepModels(first.model, first.position, firstEnd,
        second.model, second.position, secondEnd) !== null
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

function getHorizontalCollisionRadius(model) {
    const bounds = model.bbox
    const boundsRadius = bounds?.min && bounds?.max
        ? Math.hypot(
            Math.max(Math.abs(bounds.min[0]), Math.abs(bounds.max[0])),
            Math.max(Math.abs(bounds.min[2]), Math.abs(bounds.max[2]))
        )
        : 0
    return Math.max(model.collisionRadius || 0, boundsRadius)
}

function hasMovementIntent(model) {
    if (model.isPlayerControlled) {
        return Math.hypot(model.flightVelocity[0], model.flightVelocity[2]) > 1e-8
    }
    return !model.isGathering && model.pathIndex < model.path.length
}

function resolveMovableOverlaps(models) {
    const recovering = new Set()
    for (let iteration = 0; iteration < models.length; iteration++) {
        let changed = false
        for (let i = 0; i < models.length; i++) {
            for (let j = i + 1; j < models.length; j++) {
                const first = models[i]
                const second = models[j]
                const deltaX = second.position[0] - first.position[0]
                const deltaZ = second.position[2] - first.position[2]
                const distance = Math.hypot(deltaX, deltaZ)
                const directionX = distance > 1e-8 ? deltaX / distance : 1
                const directionZ = distance > 1e-8 ? deltaZ / distance : 0
                const separation = getHorizontalCollisionRadius(first) +
                    getHorizontalCollisionRadius(second) + 0.08
                if (distance >= separation ||
                    !sweepModels(first, first.position, first.position, second)) continue

                const firstHasIntent = hasMovementIntent(first)
                const secondHasIntent = hasMovementIntent(second)
                const firstShare = firstHasIntent && !secondHasIntent ? 1
                    : secondHasIntent && !firstHasIntent ? 0
                        : 0.5
                const correction = separation - distance
                first.position[0] -= directionX * correction * firstShare
                first.position[2] -= directionZ * correction * firstShare
                second.position[0] += directionX * correction * (1 - firstShare)
                second.position[2] += directionZ * correction * (1 - firstShare)
                for (const model of [first, second]) {
                    model.movementVelocity[0] = 0
                    model.movementVelocity[1] = 0
                    model.avoidanceAngle = 0
                    model.avoidanceClearTime = 0
                    model.trafficWaitTime = 0
                    recovering.add(model)
                }
                changed = true
            }
        }
        if (!changed) break
    }
    return recovering
}

function replacePath(model, path, destination) {
    model.path = path.map(([x, z]) => [x, destination[1], z])
    model.pathIndex = 0
    if (model.shuttlePaths) model.shuttlePaths[model.shuttleLegIndex] = model.path
}

function updateBlockedPath(model, obstacles, movableModels, pathFinding, deltaTime) {
    if (model.isPlayerControlled || model.isGathering ||
        model.pathIndex >= model.path.length) return

    let start = model.position
    let blocked = false
    for (let index = model.pathIndex; index < model.path.length; index++) {
        const point = model.path[index]
        const end = point
        if (firstModelHit(model, start, end, obstacles)) {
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
    const path = pathFinding.findPath(
        model.position, destination,
        [...obstacles, ...movableModels.filter((other) => other !== model)],
        model
    )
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
        model
    )
    if (path) replacePath(model, path, destination)
}

export default function updateMovements(
    models,
    deltaTime,
    centerModel,
    rootStats,
    botAIsByGroup,
    pathFinding,
    pathFindingRefresh = 200
) {
    if (!Number.isFinite(pathFindingRefresh) || pathFindingRefresh <= 0) {
        throw new RangeError('Pathfinding refresh must be greater than zero')
    }

    const pathFindingRefreshSeconds = pathFindingRefresh / 1000
    const movableModels = models.filter((model) => model instanceof MovableModel)
    const obstacles = getStaticObstacles(models)
    const recoveringModels = resolveMovableOverlaps(movableModels)
    for (const model of movableModels) {
        if (model.shuttleTargets?.some((target) => !models.includes(target))) {
            model.setPath([])
        }
        if (recoveringModels.has(model)) continue
        const previousElapsed = model.pathFindingRefreshElapsed
        const elapsed = (previousElapsed ?? pathFindingRefreshSeconds) + deltaTime
        if (elapsed < pathFindingRefreshSeconds) {
            model.pathFindingRefreshElapsed = elapsed
            continue
        }

        model.pathFindingRefreshElapsed = elapsed % pathFindingRefreshSeconds
        const pathCheckDeltaTime = previousElapsed === undefined ? deltaTime : elapsed
        updateBlockedPath(model, obstacles, movableModels, pathFinding, pathCheckDeltaTime)
        updateTrafficPath(model, movableModels, obstacles, pathFinding, pathCheckDeltaTime)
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
        const hit = firstModelHit(
            state.model, state.position, plan.position, obstacles
        )
        if (hit) {
            const fraction = Math.max(0, hit.time - 1e-6)
            plan.position[0] = state.position[0] + (plan.position[0] - state.position[0]) * fraction
            plan.position[2] = state.position[2] + (plan.position[2] - state.position[2]) * fraction
            plan.reachedTarget = false
        }
    }
    resolveMovementCollisions(movementStates, movementPlans)
    for (let i = 0; i < movementPlans.length; i++) {
        const plan = movementPlans[i]
        if (!plan || !Number.isFinite(plan.rotationY)) continue
        const model = movementStates[i].model
        const smoothing = 1 - Math.exp(-5 * deltaTime)
        const pitch = model.pitch * (1 - smoothing)
        const roll = model.roll + ((plan.targetRoll || 0) - model.roll) * smoothing
        const otherModels = movementStates
            .filter((_, index) => index !== i)
            .map((state) => state.model)
        if (!model.canRotateTo(plan.rotationY, pitch, roll,
            movementStates[i].position, plan.position, [...obstacles, ...otherModels])) {
            delete plan.rotationY
        }
    }
    for (let i = 0; i < movementStates.length; i++) {
        const model = movementStates[i].model
        const completedLeg = model.applyMovementPlan(
            movementPlans[i],
            deltaTime,
            [...obstacles, ...movableModels.filter((other) => other !== model)]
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
