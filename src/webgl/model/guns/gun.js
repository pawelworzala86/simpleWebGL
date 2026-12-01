const { mat4, vec3 } = glMatrix

export class Gun {
    static nodePattern = /^gun(?:\.\d+)?$/i

    constructor(shooter, timeBetweenShots = 500, shotPower = 25, flightSpeed = 12) {
        this.shooter = shooter
        this.timeBetweenShots = timeBetweenShots
        this.shotPower = shotPower
        this.flightSpeed = flightSpeed
    }

    getMuzzlePositions() {
        const { shooter } = this
        const rootTransform = mat4.create()
        mat4.fromTranslation(rootTransform, shooter.position)
        const scale = mat4.create()
        mat4.fromScaling(scale, [shooter.scale, shooter.scale, shooter.scale])
        mat4.multiply(rootTransform, rootTransform, scale)
        mat4.multiply(rootTransform, rootTransform, shooter.model || mat4.create())

        const positions = []
        const visit = (node, parentTransform) => {
            const transform = mat4.create()
            mat4.multiply(transform, parentTransform, node.model || mat4.create())
            const pattern = this.constructor.nodePattern
            pattern.lastIndex = 0
            if (typeof node.name === 'string' && pattern.test(node.name)) {
                positions.push(Array.from(vec3.transformMat4(
                    vec3.create(), [0, 0, 0], transform
                )))
            }
            for (const child of node.childrens || []) visit(child, transform)
        }
        for (const child of shooter.childrens || []) visit(child, rootTransform)
        return positions
    }

    hasLineOfSight(target, muzzlePosition, models, checkLineOfSight) {
        return checkLineOfSight(this.shooter, target, muzzlePosition, models)
    }

    createProjectile(target, muzzlePosition, createProjectile) {
        return createProjectile(this.shooter, target, muzzlePosition, {
            shotPower: this.shotPower,
            flightSpeed: this.flightSpeed,
        })
    }
}

export default Gun
