/** Numbers what is asked of the host, and holds the questions that wait for an answer. Each is answered once: a second answer, and one after `giveUp`, finds nobody. */
export class Questions {
  private next = 1;
  private readonly asked = new Map<number, { took: (answer: never) => void; failed: (why: Error) => void }>();

  number(): number {
    return this.next++;
  }

  ask<T>(send: (id: number) => void): Promise<T> {
    return new Promise((took, failed) => {
      const id = this.number();
      this.asked.set(id, { took: took as (answer: never) => void, failed });
      send(id);
    });
  }

  answered(id: number, got: { answer: unknown } | undefined, why: string | undefined): void {
    const q = this.asked.get(id);
    this.asked.delete(id);
    if (got) q?.took(got.answer as never);
    else q?.failed(new Error(why));
  }

  /** No answer is coming. */
  giveUp(why: string): void {
    for (const q of this.asked.values()) q.failed(new Error(why));
    this.asked.clear();
  }
}
