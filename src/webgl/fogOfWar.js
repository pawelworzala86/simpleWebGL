import MovableModel from './model/game/movableModel.js'
import BuildingModel from './model/game/buildingModel.js'

export default class FogOfWar {
    constructor(bounds, playerGroup, size = 512) {
        this.bounds = bounds
        this.playerGroup = playerGroup
        this.size = size
        this.pixels = new Uint8Array(size * size)
    }

    update(models) {
        this.pixels.fill(0)
        const [minX, minZ, maxX, maxZ] = this.bounds
        const stepX = (maxX - minX) / this.size
        const stepZ = (maxZ - minZ) / this.size

        for (const model of models) {
            if (model.group !== this.playerGroup ||
                !(model instanceof MovableModel || model instanceof BuildingModel) ||
                model.health <= 0) continue

            const radius = Number.isFinite(model.defines?.visionRadius)
                ? model.defines.visionRadius
                : model instanceof BuildingModel ? 14 : 12
            const [x, , z] = model.position
            const firstX = Math.max(0, Math.floor((x - radius - minX) / stepX))
            const lastX = Math.min(this.size - 1, Math.floor((x + radius - minX) / stepX))
            const firstZ = Math.max(0, Math.floor((z - radius - minZ) / stepZ))
            const lastZ = Math.min(this.size - 1, Math.floor((z + radius - minZ) / stepZ))
            for (let row = firstZ; row <= lastZ; row++) {
                const dz = minZ + (row + 0.5) * stepZ - z
                for (let column = firstX; column <= lastX; column++) {
                    const dx = minX + (column + 0.5) * stepX - x
                    if (dx * dx + dz * dz <= radius * radius) {
                        this.pixels[row * this.size + column] = 255
                    }
                }
            }
        }
    }

    isVisible(position) {
        const [minX, minZ, maxX, maxZ] = this.bounds
        const column = Math.floor((position[0] - minX) / (maxX - minX) * this.size)
        const row = Math.floor((position[2] - minZ) / (maxZ - minZ) * this.size)
        return column >= 0 && column < this.size && row >= 0 && row < this.size &&
            this.pixels[row * this.size + column] !== 0
    }

    isModelVisible(model) {
        return (model.group === this.playerGroup &&
            (model instanceof MovableModel || model instanceof BuildingModel)) ||
            this.isVisible(model.position)
    }
}
