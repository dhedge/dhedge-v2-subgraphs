import { Address, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts';

import {
  AuthorizedCallerSet,
  LimitBuyOrderDeleted,
  LimitBuyOrderExecuted,
  LimitBuyOrderExecutionFailed,
  LimitBuyOrderSet,
  LimitSellOrderDeleted,
  LimitSellOrderExecuted,
  LimitSellOrderExecutionFailed,
  LimitSellOrderFeeSet,
  LimitSellOrderSet,
  OwnershipTransferred,
} from '../generated/MirrorLimitOrderManager/MirrorLimitOrderManager';
import {
  MirrorAuthorizedCallerSet,
  MirrorLimitOrder,
  MirrorLimitOrderEvent,
  MirrorLimitOrderKeeper,
  MirrorLimitOrderManager,
  MirrorLimitSellOrderFeeSet,
  MirrorOwnershipTransferred,
  _MirrorLimitOrderCounter,
} from '../generated/schema';

const SELL = 'SELL';
const BUY = 'BUY';

const OPEN = 'OPEN';
const EXECUTED = 'EXECUTED';
const DELETED_BY_USER = 'DELETED_BY_USER';
const DELETED_BY_KEEPER = 'DELETED_BY_KEEPER';

const PLACED = 'PLACED';
const MODIFIED = 'MODIFIED';
const EXECUTION_FAILED = 'EXECUTION_FAILED';
const DELETED = 'DELETED';

// executeLimitSellOrders and executeLimitSellOrdersSafe, which take LimitSellExecution[]
const SELL_EXECUTION_SELECTORS = ['0x2248f1af', '0x8ec3398b'];
const SELL_EXECUTIONS = '(address,address,bytes32,uint256,uint256,uint32,uint256)[]';
// executeLimitBuyOrders and executeLimitBuyOrdersSafe, which take LimitBuyExecution[]
const BUY_EXECUTION_SELECTORS = ['0x0c7a3462', '0xf942514e'];
const BUY_EXECUTIONS = '(address,address,bytes32,uint256,uint32,uint16)[]';

function eventId(event: ethereum.Event): string {
  return event.transaction.hash.toHex() + '-' + event.logIndex.toString();
}

function orderKey(side: string, vault: Address, user: Address): string {
  return side + '-' + vault.toHex() + '-' + user.toHex();
}

function loadManager(address: Address): MirrorLimitOrderManager {
  let manager = MirrorLimitOrderManager.load(address.toHex());
  if (manager === null) {
    manager = new MirrorLimitOrderManager(address.toHex());
    manager.limitSellOrderFee = BigInt.zero();
  }
  return manager;
}

// The manager holds one order per side, vault and user: the last one placed, while it is open.
function loadOpenOrder(side: string, vault: Address, user: Address): MirrorLimitOrder | null {
  const key = orderKey(side, vault, user);
  const counter = _MirrorLimitOrderCounter.load(key);
  if (counter === null) return null;

  const order = MirrorLimitOrder.load(key + '-' + counter.count.toString());
  if (order === null || order.status != OPEN) return null;
  return order;
}

function touchOrder(order: MirrorLimitOrder, event: ethereum.Event): void {
  order.transactionHashUpdated = event.transaction.hash;
  order.blockNumberUpdated = event.block.number.toI32();
  order.timeUpdated = event.block.timestamp;
}

function closeOrder(order: MirrorLimitOrder, status: string, event: ethereum.Event): void {
  order.status = status;
  order.transactionHashClosed = event.transaction.hash;
  order.blockNumberClosed = event.block.number.toI32();
  order.timeClosed = event.block.timestamp;
  touchOrder(order, event);
}

function newOrderEvent(
  type: string,
  side: string,
  user: Address,
  vault: Address,
  order: MirrorLimitOrder | null,
  event: ethereum.Event
): MirrorLimitOrderEvent {
  const entity = new MirrorLimitOrderEvent(eventId(event));
  if (order !== null) entity.order = order.id;
  entity.type = type;
  entity.side = side;
  entity.user = user;
  entity.vault = vault;
  entity.sender = event.transaction.from;
  entity.transactionHash = event.transaction.hash;
  entity.logIndex = event.logIndex.toI32();
  entity.blockNumber = event.block.number.toI32();
  entity.time = event.block.timestamp;
  return entity;
}

function setOrder(
  side: string,
  user: Address,
  vault: Address,
  amount: BigInt,
  lowerPriceD18: BigInt,
  upperPriceD18: BigInt,
  hyperEvmAccount: Address,
  pricingAssetId: BigInt,
  event: ethereum.Event
): void {
  let type = MODIFIED;
  let order = loadOpenOrder(side, vault, user);
  if (order === null) {
    type = PLACED;
    const key = orderKey(side, vault, user);
    let counter = _MirrorLimitOrderCounter.load(key);
    if (counter === null) {
      counter = new _MirrorLimitOrderCounter(key);
      counter.count = 0;
    }
    counter.count = counter.count + 1;
    counter.save();

    order = new MirrorLimitOrder(key + '-' + counter.count.toString());
    order.side = side;
    order.user = user;
    order.vault = vault;
    order.index = counter.count;
    order.status = OPEN;
    order.modificationCount = 0;
    order.failedExecutionCount = 0;
    // Only a new sell order pays the fee: msg.value must equal limitSellOrderFee.
    if (side == SELL) order.feePaid = loadManager(event.address).limitSellOrderFee;
    order.transactionHashCreated = event.transaction.hash;
    order.blockNumberCreated = event.block.number.toI32();
    order.timeCreated = event.block.timestamp;
  } else {
    order.modificationCount = order.modificationCount + 1;
  }
  order.amount = amount;
  order.lowerPriceD18 = lowerPriceD18;
  order.upperPriceD18 = upperPriceD18;
  order.hyperEvmAccount = hyperEvmAccount;
  order.pricingAssetId = pricingAssetId;
  touchOrder(order, event);
  order.save();

  const entity = newOrderEvent(type, side, user, vault, order, event);
  entity.amount = amount;
  entity.lowerPriceD18 = lowerPriceD18;
  entity.upperPriceD18 = upperPriceD18;
  entity.hyperEvmAccount = hyperEvmAccount;
  entity.pricingAssetId = pricingAssetId;
  entity.save();
}

function deleteOrder(side: string, user: Address, vault: Address, event: ethereum.Event): void {
  const order = loadOpenOrder(side, vault, user);
  if (order !== null) {
    // The user and a keeper emit the same event; a keeper is an externally owned account, so it is the sender.
    const keeper = MirrorLimitOrderKeeper.load(event.transaction.from.toHex());
    closeOrder(order, keeper !== null && keeper.authorized ? DELETED_BY_KEEPER : DELETED_BY_USER, event);
    order.save();
  }

  newOrderEvent(DELETED, side, user, vault, order, event).save();
}

// The keeper's terms of an execution are in no event, only in the array its call passes.
function setExecutionTerms(order: MirrorLimitOrder, event: ethereum.Event): void {
  const to = event.transaction.to;
  const input = event.transaction.input;
  if (to === null || !to.equals(event.address) || input.length < 4) return;

  const isSell = order.side == SELL;
  const selector = Bytes.fromUint8Array(input.subarray(0, 4)).toHex();
  if (!(isSell ? SELL_EXECUTION_SELECTORS : BUY_EXECUTION_SELECTORS).includes(selector)) return;

  const decoded = ethereum.decode(isSell ? SELL_EXECUTIONS : BUY_EXECUTIONS, Bytes.fromUint8Array(input.subarray(4)));
  if (decoded === null) return;

  let terms: ethereum.Tuple | null = null;
  const executions = decoded.toArray();
  for (let i = 0; i < executions.length; i++) {
    const execution = executions[i].toTuple();
    if (!execution[0].toAddress().equals(order.vault) || !execution[1].toAddress().equals(order.user)) continue;
    // A safe batch can try an order more than once, and the log does not say which entry executed it.
    if (terms !== null) return;
    terms = execution;
  }
  if (terms === null) return;

  if (isSell) {
    order.minUsdcOut = terms[3].toBigInt();
    order.bridgeFee = terms[4].toBigInt();
    order.executionDeadline = terms[5].toBigInt();
    order.nativeFee = terms[6].toBigInt();
  } else {
    order.minShares = terms[3].toBigInt();
    order.executionDeadline = terms[4].toBigInt();
    order.bridgeFeeBps = terms[5].toI32();
  }
}

function executeOrder(
  side: string,
  user: Address,
  vault: Address,
  amount: BigInt,
  guid: Bytes | null,
  event: ethereum.Event
): void {
  const order = loadOpenOrder(side, vault, user);
  if (order !== null) {
    order.executedAmount = amount;
    order.guid = guid;
    order.keeper = event.transaction.from;
    setExecutionTerms(order, event);
    closeOrder(order, EXECUTED, event);
    order.save();
  }

  const entity = newOrderEvent(EXECUTED, side, user, vault, order, event);
  entity.executedAmount = amount;
  entity.guid = guid;
  entity.save();
}

function failOrderExecution(side: string, user: Address, vault: Address, reason: Bytes, event: ethereum.Event): void {
  const order = loadOpenOrder(side, vault, user);
  if (order !== null) {
    order.failedExecutionCount = order.failedExecutionCount + 1;
    touchOrder(order, event);
    order.save();
  }

  const entity = newOrderEvent(EXECUTION_FAILED, side, user, vault, order, event);
  entity.reason = reason;
  entity.save();
}

export function handleLimitSellOrderSet(event: LimitSellOrderSet): void {
  const order = event.params.order;
  setOrder(
    SELL,
    event.params.user,
    event.params.vault,
    order.amount,
    order.lowerPriceD18,
    order.upperPriceD18,
    order.hyperEvmAccount,
    order.pricingAssetId,
    event
  );
}

export function handleLimitBuyOrderSet(event: LimitBuyOrderSet): void {
  const order = event.params.order;
  setOrder(
    BUY,
    event.params.user,
    event.params.vault,
    order.amount,
    order.lowerPriceD18,
    order.upperPriceD18,
    order.hyperEvmAccount,
    order.pricingAssetId,
    event
  );
}

export function handleLimitSellOrderDeleted(event: LimitSellOrderDeleted): void {
  deleteOrder(SELL, event.params.user, event.params.vault, event);
}

export function handleLimitBuyOrderDeleted(event: LimitBuyOrderDeleted): void {
  deleteOrder(BUY, event.params.user, event.params.vault, event);
}

export function handleLimitSellOrderExecuted(event: LimitSellOrderExecuted): void {
  executeOrder(SELL, event.params.user, event.params.vault, event.params.amount, event.params.guid, event);
}

export function handleLimitBuyOrderExecuted(event: LimitBuyOrderExecuted): void {
  executeOrder(BUY, event.params.user, event.params.vault, event.params.usdcAmount, null, event);
}

export function handleLimitSellOrderExecutionFailed(event: LimitSellOrderExecutionFailed): void {
  failOrderExecution(SELL, event.params.user, event.params.vault, event.params.reason, event);
}

export function handleLimitBuyOrderExecutionFailed(event: LimitBuyOrderExecutionFailed): void {
  failOrderExecution(BUY, event.params.user, event.params.vault, event.params.reason, event);
}

export function handleLimitSellOrderFeeSet(event: LimitSellOrderFeeSet): void {
  const manager = loadManager(event.address);
  manager.limitSellOrderFee = event.params.fee;
  manager.save();

  const entity = new MirrorLimitSellOrderFeeSet(eventId(event));
  entity.fee = event.params.fee;
  entity.transactionHash = event.transaction.hash;
  entity.blockNumber = event.block.number.toI32();
  entity.time = event.block.timestamp;
  entity.save();
}

export function handleAuthorizedCallerSet(event: AuthorizedCallerSet): void {
  const id = event.params.caller.toHex();
  let keeper = MirrorLimitOrderKeeper.load(id);
  if (keeper === null) keeper = new MirrorLimitOrderKeeper(id);
  keeper.authorized = event.params.authorized;
  keeper.blockNumberUpdated = event.block.number.toI32();
  keeper.timeUpdated = event.block.timestamp;
  keeper.save();

  const entity = new MirrorAuthorizedCallerSet(eventId(event));
  entity.caller = event.params.caller;
  entity.authorized = event.params.authorized;
  entity.transactionHash = event.transaction.hash;
  entity.blockNumber = event.block.number.toI32();
  entity.time = event.block.timestamp;
  entity.save();
}

export function handleOwnershipTransferred(event: OwnershipTransferred): void {
  const manager = loadManager(event.address);
  manager.owner = event.params.newOwner;
  manager.save();

  const entity = new MirrorOwnershipTransferred(eventId(event));
  entity.previousOwner = event.params.previousOwner;
  entity.newOwner = event.params.newOwner;
  entity.transactionHash = event.transaction.hash;
  entity.blockNumber = event.block.number.toI32();
  entity.time = event.block.timestamp;
  entity.save();
}
