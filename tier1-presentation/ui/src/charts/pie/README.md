# charts/pie

Donut chart with a legend (UAT-05: the Lever studio's savings by broad category, annualised). `Pie` takes slices
`{ key, label, value, share }`: the share (0..1) is tier 2's and sets the angle; nothing is summed or divided here.
`pieGeometry` lays the shares end to end from 12 o'clock. Colours are the `color.series` tokens by slot; hover lights
a slice and its legend row together.
