import { Pool } from '../generated/schema';
import {
  ManagerUpdated as ManagerUpdatedEvent,
  PoolManagerLogic,
} from "../generated/templates/PoolLogic/PoolManagerLogic";

export function handleManagerUpdated(event: ManagerUpdatedEvent): void {
  // The event comes from the vault's manager logic contract, while pools are keyed by the vault address.
  const tryPoolLogic = PoolManagerLogic.bind(event.address).try_poolLogic();
  if (tryPoolLogic.reverted) {
    return;
  }
  const pool = Pool.load(tryPoolLogic.value.toHexString());

  if (pool) {
    pool.manager = event.params.newManager;
    pool.managerName = event.params.newManagerName;
    pool.save();
  }
}
