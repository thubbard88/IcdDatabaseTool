/**
 * What the arrangement of a block diagram takes and gives (issue 442). The types are its own: the stored records of
 * blocks (issue 428) are not there yet, and the command line may need a picture too.
 *
 * x goes right and y goes down. A place is the left upper corner of a block.
 */

export interface Point { x: number; y: number }

export interface ArrangeBlock {
  id: string;
  width: number;
  height: number;
  /** Ids of the ports at the left edge, from the top. */
  inPorts: string[];
  /** Ids of the ports at the right edge, from the top. */
  outPorts: string[];
  /** The place that a person chose. It is never changed. */
  place?: Point;
}

/** A port of a block, or, without `block`, a port of the parent block. */
export interface PortRef { block?: string; port: string }

/** `from` is an out port of a block or an in port of the parent. `to` is an in port of a block or an out port of the parent. */
export interface ArrangeLine { id: string; from: PortRef; to: PortRef; /** It passes a delay, so it does not count for the columns. */ delayed: boolean }

export interface Diagram {
  blocks: ArrangeBlock[];
  lines: ArrangeLine[];
  /** The ports of the parent block, which stand at the left edge, from the top. */
  inPorts: string[];
  /** The ports of the parent block, which stand at the right edge, from the top. */
  outPorts: string[];
}

export interface RoutedLine {
  id: string;
  /** From the out port to the in port. Each step is level or upright. */
  points: Point[];
  /**
   * False when no route was found that keeps away from all blocks and all other lines. The line is then drawn the short
   * way and can cross a block or lie on a line. This happens when blocks that a person placed overlap or nearly touch,
   * when two lines end at one in port, and when the ports of a block are less than 3 apart.
   */
  clean: boolean;
}

/** The lines of one out port. */
export interface Trunk {
  from: PortRef;
  lines: string[];
  /** The part from the out port that all of these lines share. */
  points: Point[];
  /** Where a line branches off. */
  dots: Point[];
}

/**
 * Something that the picture could not show as it is. A Git merge can leave such things, and they must not stop the
 * picture. A `line` is not drawn. A `block` or a `port` has an ID that is there twice.
 */
export interface LeftOut { kind: 'block' | 'line' | 'port'; id: string; reason: string }

export interface Arrangement {
  /** Sorted by kind and ID. */
  leftOut: LeftOut[];
  /** With the sizes that they were given, so that a later call sees which blocks changed. */
  blocks: (Point & { id: string; width: number; height: number })[];
  /** Where the line of each port of the parent block starts or ends. */
  inPorts: (Point & { id: string })[];
  outPorts: (Point & { id: string })[];
  lines: RoutedLine[];
  trunks: Trunk[];
}
