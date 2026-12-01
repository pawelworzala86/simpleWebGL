import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const context = {}
runInNewContext(readFileSync(new URL('../dist/gl-matrix-min.js', import.meta.url), 'utf8'), context)
globalThis.glMatrix = context.glMatrix

const { createProjectile, hasLineOfSight } =
    await import('../src/webgl/projectiles.js')
const { default: Gun } = await import('../src/webgl/model/guns/gun.js')

function box(x, y, z) {
    return {
        position: [
            -x, -y, -z, x, -y, -z, x, y, -z, -x, y, -z,
            -x, -y, z, x, -y, z, x, y, z, -x, y, z,
        ],
        indices: [
            0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
            0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
            0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7,
        ],
    }
}

function collider(geometry, position) {
    return {
        collisionGeometry: geometry,
        model: glMatrix.mat4.create(),
        position,
        scale: 1,
        bbox: { min: [-1, -1, -1], max: [1, 1, 1] },
    }
}

function node(name, position) {
    const model = glMatrix.mat4.create()
    glMatrix.mat4.fromTranslation(model, position)
    return { name, model, childrens: [] }
}

test('default gun uses named nodes and the complete model transform', () => {
    const rotation = glMatrix.mat4.create()
    glMatrix.mat4.fromYRotation(rotation, Math.PI / 2)
    const shooter = {
        position: [10, 2, -3],
        scale: 2,
        model: rotation,
        childrens: [
            node('gun.001', [1, 0, 0]),
            node('gun.002', [-1, 0, 0]),
            node('turret', [0, 0, 3]),
        ],
    }

    const positions = new Gun(shooter).getMuzzlePositions()
    assert.equal(positions.length, 2)
    assert.ok(Math.abs(positions[0][0] - 10) < 1e-8)
    assert.ok(Math.abs(positions[0][1] - 2) < 1e-8)
    assert.ok(Math.abs(positions[0][2] + 5) < 1e-8)
    assert.ok(Math.abs(positions[1][0] - 10) < 1e-8)
    assert.ok(Math.abs(positions[1][1] - 2) < 1e-8)
    assert.ok(Math.abs(positions[1][2] + 1) < 1e-8)
    assert.deepEqual(
        new Gun({ position: [0, 0, 0], scale: 1, childrens: [] }).getMuzzlePositions(),
        []
    )

    class AlternateGun extends Gun {
        static nodePattern = /^turret$/i
    }
    assert.equal(new AlternateGun(shooter).getMuzzlePositions().length, 1)
})

test('projectiles spawn at the gun muzzle and require a clear line to the target', () => {
    const shooter = { group: 'player' }
    const target = collider(box(0.5, 0.5, 0.5), [5, 0, 0])
    const muzzle = [0, 0.2, 0]
    target.bbox = { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }

    const projectile = createProjectile(shooter, target, muzzle)
    assert.deepEqual(projectile.position, muzzle)
    assert.ok(hasLineOfSight(shooter, target, muzzle, [shooter, target]))

    const blocker = collider(box(0.2, 0.5, 0.5), [2, 0.2, 0])
    assert.equal(hasLineOfSight(shooter, target, muzzle, [shooter, blocker, target]), false)
})

test('gun settings control shot interval, power, and projectile speed', () => {
    const shooter = { group: 'player' }
    const target = collider(box(0.5, 0.5, 0.5), [5, 0, 0])
    target.bbox = { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }
    const gun = new Gun(shooter, 300, 40, 20)
    const projectile = gun.createProjectile(target, [0, 0.2, 0], createProjectile)

    assert.equal(gun.timeBetweenShots, 300)
    assert.equal(projectile.damage, 40)
    assert.equal(Math.hypot(...projectile.velocity), 20)
})
