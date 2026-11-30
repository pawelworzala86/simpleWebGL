import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'

const projectileSpeed = 12
const projectileRadius = 0.035
const projectileRange = 36

function targetHeight(target) {
    return target.bbox
        ? (target.bbox.min[1] + target.bbox.max[1]) / 2
        : 0.12
}

export function createProjectile(shooter, target) {
    const aim = [
        target.position[0] - shooter.position[0],
        target.position[1] + targetHeight(target) - (shooter.position[1] + 0.12),
        target.position[2] - shooter.position[2],
    ]
    const distance = Math.hypot(...aim)
    if (distance < 1e-8) return null

    const direction = aim.map((value) => value / distance)
    const muzzleDistance = Math.min(shooter.collisionRadius + 0.06, distance / 2)
    return {
        source: shooter,
        group: shooter.group,
        position: [
            shooter.position[0] + direction[0] * muzzleDistance,
            shooter.position[1] + 0.12 + direction[1] * muzzleDistance,
            shooter.position[2] + direction[2] * muzzleDistance,
        ],
        velocity: direction.map((value) => value * projectileSpeed),
        radius: projectileRadius,
        damage: 25,
        remainingDistance: projectileRange,
    }
}

function sphereHit(start, motion, radius) {
    const c = start.reduce((sum, value) => sum + value * value, 0) - radius * radius
    if (c <= 0) return 0
    const a = motion.reduce((sum, value) => sum + value * value, 0)
    if (a < 1e-12) return null
    const b = 2 * start.reduce((sum, value, axis) => sum + value * motion[axis], 0)
    const discriminant = b * b - 4 * a * c
    if (discriminant < 0) return null
    const time = (-b - Math.sqrt(discriminant)) / (2 * a)
    return time >= 0 && time <= 1 ? time : null
}

function boundsHit(start, motion, bbox, radius) {
    let entry = 0
    let exit = 1
    for (let axis = 0; axis < 3; axis++) {
        const min = bbox.min[axis] - radius
        const max = bbox.max[axis] + radius
        if (Math.abs(motion[axis]) < 1e-12) {
            if (start[axis] < min || start[axis] > max) return null
            continue
        }
        let near = (min - start[axis]) / motion[axis]
        let far = (max - start[axis]) / motion[axis]
        if (near > far) [near, far] = [far, near]
        entry = Math.max(entry, near)
        exit = Math.min(exit, far)
        if (entry > exit) return null
    }
    return entry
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
            const start = projectile.position.map((value, axis) => value - previous[axis])
            const relativeMotion = motion.map((value, axis) =>
                value - (model.position[axis] - previous[axis]) * fraction
            )
            let hit
            if (model instanceof MovableModel) {
                start[1] -= targetHeight(model)
                hit = sphereHit(start, relativeMotion, model.collisionRadius + projectile.radius)
            } else if (model.bbox) {
                hit = boundsHit(start, relativeMotion, model.bbox, projectile.radius)
            } else {
                throw new TypeError('Damageable buildings must have a bounding box.')
            }
            if (hit !== null && (!firstHit || hit < firstHit.time)) {
                firstHit = { model, time: hit }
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
