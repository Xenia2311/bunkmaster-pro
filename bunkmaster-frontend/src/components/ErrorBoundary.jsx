import { Component } from "react";

/** A crash on one screen shows a way out instead of a blank page */
export default class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error, info) { console.error(error, info); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app-shell">
        <div className="surface" style={{ textAlign: "center", padding: 48 }}>
          <h2>This screen stopped working</h2>
          <p style={{ margin: "10px 0 20px" }}>Your saved data is safe. Reload to carry on.</p>
          <button className="btn btn--primary" onClick={() => window.location.assign("/")}>Reload</button>
        </div>
      </div>
    );
  }
}
