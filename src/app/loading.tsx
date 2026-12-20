export default function Loading() {
  return <main className="site-main studio inside page-loading" aria-busy="true">
    <div className="bound">
      <p className="sr" role="status">正在加载页面…</p>
      <div className="loading-heading" aria-hidden="true"/>
      <div className="loading-body" aria-hidden="true"/>
    </div>
  </main>;
}
