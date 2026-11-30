import BuildingModel from './model/game/buildingModel.js'
import ResourceModel from './model/game/resourceModel.js'
import { sweepModels } from './collisionGeometry.js'

export function getStaticObstacles(models) {
    for (const model of models) {
        if ((model instanceof BuildingModel || model instanceof ResourceModel) && !model.collisionGeometry) {
            throw new TypeError('Static obstacles must have collision geometry')
        }
    }
    return models.filter((model) => !model.isMovable && model.collisionGeometry)
}

export function firstModelHit(model, start, end, obstacles) {
    let first = null
    for (const obstacle of obstacles) {
        const hit = sweepModels(model, start, end, obstacle)
        if (hit && (!first || hit.time < first.time)) first = hit
    }
    return first
}

export function getObstacleBounds(obstacle, radius, clearance = 0, threeDimensional = false) {
    const padding = radius + clearance
    const axes = threeDimensional ? [0, 1, 2] : [0, 2]
    return axes.map((axis) => [
        obstacle.position[axis] + obstacle.bbox.min[axis] - padding,
        obstacle.position[axis] + obstacle.bbox.max[axis] + padding,
    ])
}

export function sweepBounds(start, end, bounds) {
    let entry = 0
    let exit = 1
    let normalAxis = -1
    let normalSign = 0
    let inside = true
    let nearestDistance = Infinity
    let nearestAxis = -1
    let nearestSign = 0

    for (let axis = 0; axis < bounds.length; axis++) {
        const [min, max] = bounds[axis]
        const from = start[axis]
        const direction = end[axis] - from
        if (from < min || from > max) inside = false
        if (from - min < nearestDistance) {
            nearestDistance = from - min
            nearestAxis = axis
            nearestSign = -1
        }
        if (max - from < nearestDistance) {
            nearestDistance = max - from
            nearestAxis = axis
            nearestSign = 1
        }
        if (Math.abs(direction) < 1e-10) {
            if (from < min || from > max) return null
            continue
        }

        let near = (min - from) / direction
        let far = (max - from) / direction
        let sign = -1
        if (near > far) {
            [near, far] = [far, near]
            sign = 1
        }
        if (near > entry) {
            entry = near
            normalAxis = axis
            normalSign = sign
        }
        exit = Math.min(exit, far)
        if (entry > exit) return null
    }

    if (inside) {
        for (let axis = 0; axis < bounds.length; axis++) {
            const direction = end[axis] - start[axis]
            if (start[axis] <= bounds[axis][0] && direction > 0) {
                return { time: 0, axis, sign: -1 }
            }
            if (start[axis] >= bounds[axis][1] && direction < 0) {
                return { time: 0, axis, sign: 1 }
            }
        }
        if ((end[nearestAxis] - start[nearestAxis]) * nearestSign >= 0) return null
        return { time: 0, axis: nearestAxis, sign: nearestSign }
    }
    if (exit < 0 || entry > 1 || normalAxis === -1) return null
    return { time: Math.max(0, entry), axis: normalAxis, sign: normalSign }
}

export function firstObstacleHit(start, end, obstacles, radius, clearance = 0, threeDimensional = false) {
    let first = null
    for (const obstacle of obstacles) {
        const hit = sweepBounds(
            start,
            end,
            getObstacleBounds(obstacle, radius, clearance, threeDimensional)
        )
        if (hit && (!first || hit.time < first.time)) first = hit
    }
    return first
}
