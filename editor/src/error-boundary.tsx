/**
 * The last line of defence. An error while the page is drawn (a bug, or a project shaped in a way nobody thought of) used to leave an empty page,
 * and the address of the project made it come back at every reload. Now the page says what happened and gives the way out: the library.
 */
import { Component, type ComponentChildren } from 'preact';

export class ErrorBoundary extends Component<{ children?: ComponentChildren }, { error?: unknown }> {
  override state: { error?: unknown } = {};

  override componentDidCatch(error: unknown): void {
    console.error(error);
    this.setState({ error: error ?? new Error('unknown error') });
  }

  override render() {
    const { error } = this.state;
    if (error === undefined) return this.props.children;
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return (
      <main class="crash">
        <div role="alert">
          <h1>The editor could not draw this screen</h1>
          <p>Something went wrong while the page was being drawn. Nothing was changed or deleted by it: your projects are as they were.</p>
        </div>
        <pre class="crash-text">{text.slice(0, 300)}</pre>
        <div class="row">
          <button
            type="button"
            class="primary"
            onClick={() => {
              location.hash = '#/';
              this.setState({ error: undefined });
            }}
          >
            Back to the library
          </button>
          <button type="button" onClick={() => location.reload()}>
            Reload the page
          </button>
        </div>
      </main>
    );
  }
}
