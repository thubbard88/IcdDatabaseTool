const W = 160;
/** Middles of the three columns. */
const X = [90, 270, 450];
const ADCS = [['ADC-L', 'CAN-A'], ['ADC-C', 'CAN-B'], ['ADC-R', 'CAN-C']];

function Box({ x, y, w = W, kind, name, line, shared }: { x: number; y: number; w?: number; kind: string; name: string; line: string; shared?: boolean }) {
  return (
    <g>
      <rect className={shared ? 'shared' : undefined} x={x - w / 2} y={y} width={w} height={58} rx={5} />
      <text className="kind" x={x} y={y + 16}>{kind}</text>
      <text className="name" x={x} y={y + 33}>{name}</text>
      <text x={x} y={y + 49}>{line}</text>
    </g>
  );
}
const Arrow = ({ from, to, y, h }: { from: number; to: number; y: number; h: number }) => (
  <><path d={`M${from} ${y}L${to} ${y + h - 6}`} /><path className="tip" d={`M${to} ${y + h}l-4 -8h8z`} /></>
);

/** One definition and one interface, three installations, and a receiver that takes two of them as its sources. */
export function SharedDrawing() {
  return (
    <div className="scroll-x">
      <svg className="phil-drawing" viewBox="0 0 540 312" role="img" aria-label="The LRU description ADC-500 air data 1.2 names the message definition AirData_Status 1.2. The installed LRUs ADC-L, ADC-C and ADC-R use that description, and each sends the message on a bus of its own. FCC-2 takes Air data 1 from ADC-L and Air data 2 from ADC-C.">
        <Box shared x={150} y={4} w={220} kind="Message definition" name="AirData_Status 1.2" line="signals, layout, rate" />
        <Box shared x={400} y={4} w={220} kind="LRU description" name="ADC-500 air data 1.2" line="sends AirData_Status" />
        <path d="M290 33H266" /><path className="tip" d="M260 33l8 -4v8z" />
        <path className="uses" d={`M400 62V86M${X[0]} 86H${X[2]}${X.map((x) => `M${x} 86V104`).join('')}`} />
        <text className="kind" x={345} y={80}>used by all three</text>
        {ADCS.map(([name, bus], i) => <Box key={name} x={X[i]} y={104} kind="Installed LRU" name={name} line={`sends on ${bus}`} />)}
        <Arrow from={X[0]} to={130} y={162} h={78} />
        <Arrow from={X[1]} to={230} y={162} h={78} />
        <text className="kind" x={66} y={206}>Source of</text><text className="kind" x={66} y={220}>Air data 1</text>
        <text className="kind" x={296} y={206}>Source of</text><text className="kind" x={296} y={220}>Air data 2</text>
        <Box x={180} y={240} w={220} kind="Installed LRU" name="FCC-2" line="needs Air data 1 and Air data 2" />
        <text className="kind" x={X[2]} y={206}>FCC-3 and FCC-4</text><text className="kind" x={X[2]} y={220}>listen to this one</text>
      </svg>
    </div>
  );
}
