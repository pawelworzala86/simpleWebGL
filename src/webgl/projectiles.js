import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'
import { sweepModels } from './collisionGeometry.js'

const projectileSpeed = 12
const projectileRadius = 0.035
const projectileRange = 36

function targetHeight(target) {
    return target.bbox
        ? (target.bbox.min[1] + target.bbox.max[1]) / 2
        : 0.12
}

function targetPoint(target) {
    return [
        target.position[0],
        target.position[1] + targetHeight(target),
        target.position[2],
    ]
}

export function hasLineOfSight(shooter, target, muzzlePosition, models) {
    const destination = targetPoint(target)
    if (Math.hypot(...destination.map((value, axis) => value - muzzlePosition[axis])) < 1e-8) {
        return false
    }

    const projectile = projectileModel(projectileRadius)
    for (const model of models) {
        if (model === shooter || model === target || !model.collisionGeometry) continue
        if (sweepModels(projectile, muzzlePosition, destination, model)) return false
    }
    return true
}

export function createProjectile(
    shooter,
    target,
    muzzlePosition,
    { shotPower = 25, flightSpeed = 12 } = {}
) {
    if (!muzzlePosition || muzzlePosition.length !== 3 ||
        !Array.from(muzzlePosition).every(Number.isFinite)) {
        throw new TypeError('Projectile requires a valid gun muzzle position.')
    }
    const destination = targetPoint(target)
    const aim = [
        destination[0] - muzzlePosition[0],
        destination[1] - muzzlePosition[1],
        destination[2] - muzzlePosition[2],
    ]
    const distance = Math.hypot(...aim)
    if (distance < 1e-8) return null

    const direction = aim.map((value) => value / distance)
    return {
        source: shooter,
        group: shooter.group,
        position: [...muzzlePosition],
        velocity: direction.map((value) => value * flightSpeed),
        radius: projectileRadius,
        damage: shotPower,
        remainingDistance: projectileRange,
    }
}

const projectileModels = new Map()
function projectileModel(radius) {
    if (!projectileModels.has(radius)) {
        projectileModels.set(radius, {
            collisionGeometry: {
                position: [radius, 0, 0, -radius, 0, 0, 0, radius, 0, 0, -radius, 0, 0, 0, radius, 0, 0, -radius],
                indices: [0, 2, 4, 4, 2, 1, 1, 2, 5, 5, 2, 0, 4, 3, 0, 1, 3, 4, 5, 3, 1, 0, 3, 5],
            },
        })
    }
    return projectileModels.get(radius)
}

export function updateProjectiles(projectiles, models, previousPositions, deltaTime, onHit) {
    for (let index = projectiles.length - 1; index >= 0; index--) {
        const projectile = projectiles[index]
        const speed = Math.hypot(...projectile.velocity)
        const stepTime = Math.min(deltaTime, projectile.remainingDistance / speed)
        const fraction = deltaTime > 0 ? stepTime / deltaTime : 0
        const motion = projectile.velocity.map((value) => value * stepTime)
        let firstHit = null

        for (const model of models) {
            if (!(model instanceof MovableModel || model instanceof BuildingModel) ||
                typeof model.group !== 'string' || model.group === projectile.group ||
                model.damageable === false || model.health <= 0) continue

            const previous = previousPositions.get(model) || model.position
            const end = projectile.position.map((value, axis) => value + motion[axis])
            const targetEnd = previous.map((value, axis) =>
                value + (model.position[axis] - value) * fraction
            )
            const hit = sweepModels(projectileModel(projectile.radius),
                projectile.position, end, model, previous, targetEnd)
            if (hit && (!firstHit || hit.time < firstHit.time)) {
                firstHit = { model, time: hit.time }
            }
        }

        if (firstHit) {
            for (let axis = 0; axis < 3; axis++) {
                projectile.position[axis] += motion[axis] * firstHit.time
            }
            projectiles.splice(index, 1)
            onHit(projectile, firstHit.model)
            continue
        }

        for (let axis = 0; axis < 3; axis++) projectile.position[axis] += motion[axis]
        projectile.remainingDistance -= speed * stepTime
        if (projectile.remainingDistance <= 1e-8) projectiles.splice(index, 1)
    }
}
