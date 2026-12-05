const numberFormat = new Intl.NumberFormat('pl-PL')
const resourceLabels = {
    energy: ['Prąd', '%'],
    steel: ['Metal', ''],
    hydrogen: ['Wodór', ''],
}

function getElement(id) {
    const element = document.getElementById(id)
    if (!element) throw new Error(`Missing GUI element "#${id}".`)
    return element
}

export default function createGameGui(engine) {
    const resourceValues = {
        energy: getElement('energyValue'),
        steel: getElement('steelValue'),
        hydrogen: getElement('hydrogenValue'),
    }
    const buildingPanel = getElement('buildingPanel')
    const productionMessage = getElement('productionMessage')

    function refresh() {
        const resources = engine.player.resources.storage
        for (const [resource, element] of Object.entries(resourceValues)) {
            const value = numberFormat.format(resources[resource])
            element.textContent = value
            const [label, unit] = resourceLabels[resource]
            element.closest('.resource-card')
                .setAttribute('aria-label', `${label}: ${value}${unit}`)
        }
        buildingPanel.hidden = engine.activeBuilding === null
        productionMessage.textContent = engine.settings.productionMessage
    }

    async function produce(type) {
        try {
            await engine.settings.addModel(type)
        } catch (error) {
            console.error(`Unable to produce "${type}".`, error)
            const details = error instanceof Error ? error.message : String(error)
            engine.settings.productionMessage = `Błąd produkcji: ${details}`
            refresh()
        }
    }

    for (const button of document.querySelectorAll('[data-unit-type]')) {
        button.addEventListener('click', () => {
            void produce(button.dataset.unitType)
        })
    }

    refresh()
    return { refresh }
}
