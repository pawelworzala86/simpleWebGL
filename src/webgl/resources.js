import Scope from './../red/factories/scope.js'

export function trySpendResources(storage, cost) {
    if (!storage || typeof storage !== 'object' ||
        !cost || typeof cost !== 'object') {
        throw new TypeError('Resource storage and cost must be objects.')
    }

    const entries = Object.entries(cost)
    for (const [resource, amount] of entries) {
        if (!Number.isFinite(amount) || amount < 0) {
            throw new RangeError(`Invalid cost for resource "${resource}".`)
        }
        if (!Number.isFinite(storage[resource]) || storage[resource] < 0) {
            throw new TypeError(`Invalid stored amount for resource "${resource}".`)
        }
        if (storage[resource] < amount) return false
    }

    for (const [resource, amount] of entries) {
        storage[resource] -= amount
    }
    return true
}

export function refundResources(storage, cost) {
    if (!storage || typeof storage !== 'object' ||
        !cost || typeof cost !== 'object') {
        throw new TypeError('Resource storage and cost must be objects.')
    }

    for (const [resource, amount] of Object.entries(cost)) {
        if (!Number.isFinite(amount) || amount < 0 ||
            !Number.isFinite(storage[resource]) || storage[resource] < 0) {
            throw new TypeError(`Invalid resource refund for "${resource}".`)
        }
    }
    for (const [resource, amount] of Object.entries(cost)) {
        storage[resource] += amount
    }
}

export class Resources {
    storage = {}
    constructor(){
        this.storage = new Scope({
            energy: 100,
            steel: 100,
            hydrogen: 100,
        })
    }
}

export default Resources