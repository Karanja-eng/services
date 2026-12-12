import { openDetail, useDetails, useDetailsSelector } from '../Details/detailsStore';

/** The "Details/" folder. Merge into the existing Navigator tree. */
export function DetailsNavigator() {
  const { store } = useDetails();
  const order = useDetailsSelector((s) => s.order);
  const byId = useDetailsSelector((s) => s.byId);
  const activeId = useDetailsSelector((s) => s.activeId);
  return (
    <nav aria-label="Details">
      <strong>Details/</strong>
      <ul>
        {order.map((id) => (
          <li key={id}>
            <button aria-current={id === activeId} onClick={() => store.dispatch(openDetail(id))}>
              Detail {byId[id].number} (1:{byId[id].scale})
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
