import { Address, BigInt, Bytes, ethereum } from '@graphprotocol/graph-ts';
import { afterEach, assert, clearStore, describe, newMockEvent, test } from 'matchstick-as/assembly/index';

import {
  AuthorizedCallerSet,
  LimitBuyOrderExecuted,
  LimitBuyOrderSet,
  LimitSellOrderDeleted,
  LimitSellOrderExecuted,
  LimitSellOrderExecutionFailed,
  LimitSellOrderFeeSet,
  LimitSellOrderSet,
  OwnershipTransferred,
} from '../generated/MirrorLimitOrderManager/MirrorLimitOrderManager';
import { MirrorLimitOrder, MirrorLimitOrderEvent } from '../generated/schema';
import {
  handleAuthorizedCallerSet,
  handleLimitBuyOrderExecuted,
  handleLimitBuyOrderSet,
  handleLimitSellOrderDeleted,
  handleLimitSellOrderExecuted,
  handleLimitSellOrderExecutionFailed,
  handleLimitSellOrderFeeSet,
  handleLimitSellOrderSet,
  handleOwnershipTransferred,
} from '../src/mirror-limit-order-manager';

const MANAGER = Address.fromString('0x9999999999999999999999999999999999999999');
const VAULT = Address.fromString('0xc27cb60d43cf1b69715e5d9c84690e24d31aa0b6');
const USER = Address.fromString('0x1111111111111111111111111111111111111111');
const KEEPER = Address.fromString('0x3333333333333333333333333333333333333333');
const SELL_ORDER = 'SELL-0xc27cb60d43cf1b69715e5d9c84690e24d31aa0b6-0x1111111111111111111111111111111111111111-';
const BUY_ORDER = 'BUY-0xc27cb60d43cf1b69715e5d9c84690e24d31aa0b6-0x1111111111111111111111111111111111111111-';
const GUID = '0x00000000000000000000000000000000000000000000000000000000000000bb';
const FEE = BigInt.fromString('500000000000000');

// cast calldata "executeLimitSellOrdersSafe((address,address,bytes32,uint256,uint256,uint32,uint256)[])"
//   "[(VAULT,0x2222…,0x…aa,1,2,3,4),(VAULT,USER,0x…aa,95000000,70000,1800000000,205000000000000)]"
const SELL_EXECUTION_CALL =
  '0x8ec3398b00000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000002000000000000000000000000c27cb60d43cf1b69715e5d9c84690e24d31aa0b6000000000000000000000000222222222222222222222222222222222222222200000000000000000000000000000000000000000000000000000000000000aa0000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000004000000000000000000000000c27cb60d43cf1b69715e5d9c84690e24d31aa0b6000000000000000000000000111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000000aa0000000000000000000000000000000000000000000000000000000005a995c00000000000000000000000000000000000000000000000000000000000011170000000000000000000000000000000000000000000000000000000006b49d2000000000000000000000000000000000000000000000000000000ba72482dd000';
// cast calldata "executeLimitBuyOrders((address,address,bytes32,uint256,uint32,uint16)[])"
//   "[(VAULT,USER,0x…aa,4000000000000000000,1800000000,14)]"
const BUY_EXECUTION_CALL =
  '0x0c7a346200000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000001000000000000000000000000c27cb60d43cf1b69715e5d9c84690e24d31aa0b6000000000000000000000000111111111111111111111111111111111111111100000000000000000000000000000000000000000000000000000000000000aa0000000000000000000000000000000000000000000000003782dace9d900000000000000000000000000000000000000000000000000000000000006b49d200000000000000000000000000000000000000000000000000000000000000000e';

let logIndex = 0;

function mockLog(parameters: ethereum.EventParam[], sender: Address): ethereum.Event {
  const event = newMockEvent();
  logIndex += 1;
  event.address = MANAGER;
  event.logIndex = BigInt.fromI32(logIndex);
  event.transaction.from = sender;
  event.transaction.to = MANAGER;
  event.parameters = parameters;
  return event;
}

function eventId(event: ethereum.Event): string {
  return event.transaction.hash.toHex() + '-' + event.logIndex.toString();
}

function address(name: string, value: Address): ethereum.EventParam {
  return new ethereum.EventParam(name, ethereum.Value.fromAddress(value));
}

function uint(name: string, value: BigInt): ethereum.EventParam {
  return new ethereum.EventParam(name, ethereum.Value.fromUnsignedBigInt(value));
}

function orderLog(amount: i32, lowerPriceD18: i32): ethereum.Event {
  const order = changetype<ethereum.Tuple>([
    ethereum.Value.fromI32(amount),
    ethereum.Value.fromI32(lowerPriceD18),
    ethereum.Value.fromI32(1000),
    ethereum.Value.fromAddress(USER),
    ethereum.Value.fromI32(110002),
  ]);
  return mockLog(
    [address('user', USER), address('vault', VAULT), new ethereum.EventParam('order', ethereum.Value.fromTuple(order))],
    USER
  );
}

function setSellOrder(amount: i32, lowerPriceD18: i32): void {
  handleLimitSellOrderSet(changetype<LimitSellOrderSet>(orderLog(amount, lowerPriceD18)));
}

function sellExecutedLog(): ethereum.Event {
  return mockLog(
    [
      address('user', USER),
      address('vault', VAULT),
      uint('amount', BigInt.fromI32(40)),
      new ethereum.EventParam('guid', ethereum.Value.fromFixedBytes(Bytes.fromHexString(GUID))),
    ],
    KEEPER
  );
}

function deleteSellOrder(sender: Address): void {
  handleLimitSellOrderDeleted(
    changetype<LimitSellOrderDeleted>(mockLog([address('user', USER), address('vault', VAULT)], sender))
  );
}

function failSellExecution(): string {
  const log = mockLog(
    [
      address('user', USER),
      address('vault', VAULT),
      new ethereum.EventParam('reason', ethereum.Value.fromBytes(Bytes.fromHexString('0x12345678'))),
    ],
    KEEPER
  );
  handleLimitSellOrderExecutionFailed(changetype<LimitSellOrderExecutionFailed>(log));
  return eventId(log);
}

function setKeeper(authorized: boolean): void {
  handleAuthorizedCallerSet(
    changetype<AuthorizedCallerSet>(
      mockLog(
        [address('caller', KEEPER), new ethereum.EventParam('authorized', ethereum.Value.fromBoolean(authorized))],
        USER
      )
    )
  );
}

describe('MirrorLimitOrderManager', () => {
  afterEach(() => {
    clearStore();
  });

  test('a new sell order records the fee in force, and setting it again modifies it', () => {
    handleLimitSellOrderFeeSet(changetype<LimitSellOrderFeeSet>(mockLog([uint('fee', FEE)], USER)));
    setSellOrder(100, 50);
    setSellOrder(100, 60);

    assert.entityCount('MirrorLimitOrder', 1);
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'OPEN');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'feePaid', FEE.toString());
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'lowerPriceD18', '60');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'pricingAssetId', '110002');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'modificationCount', '1');
    assert.entityCount('MirrorLimitOrderEvent', 2);
    assert.fieldEquals('MirrorLimitOrderManager', MANAGER.toHex(), 'limitSellOrderFee', FEE.toString());
  });

  test('a failed execution keeps the order open and stores the revert data', () => {
    setSellOrder(100, 50);
    const failure = failSellExecution();

    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'OPEN');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'failedExecutionCount', '1');
    assert.fieldEquals('MirrorLimitOrderEvent', failure, 'type', 'EXECUTION_FAILED');
    assert.fieldEquals('MirrorLimitOrderEvent', failure, 'order', SELL_ORDER + '1');
    assert.fieldEquals('MirrorLimitOrderEvent', failure, 'reason', '0x12345678');
  });

  test('a failed execution of an order already closed is stored without an order', () => {
    const failure = failSellExecution();

    assert.entityCount('MirrorLimitOrder', 0);
    assert.assertTrue(MirrorLimitOrderEvent.load(failure)!.order === null);
  });

  test('a sell execution closes the order with the terms of its entry in the keeper call', () => {
    setSellOrder(100, 50);
    const log = sellExecutedLog();
    log.transaction.input = Bytes.fromHexString(SELL_EXECUTION_CALL);
    handleLimitSellOrderExecuted(changetype<LimitSellOrderExecuted>(log));

    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'EXECUTED');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'executedAmount', '40');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'guid', GUID);
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'keeper', KEEPER.toHex());
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'minUsdcOut', '95000000');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'bridgeFee', '70000');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'executionDeadline', '1800000000');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'nativeFee', '205000000000000');
    assert.fieldEquals('MirrorLimitOrderEvent', eventId(log), 'guid', GUID);
  });

  test('a sell execution not called on the manager leaves the terms empty', () => {
    setSellOrder(100, 50);
    const log = sellExecutedLog();
    log.transaction.to = KEEPER;
    log.transaction.input = Bytes.fromHexString(SELL_EXECUTION_CALL);
    handleLimitSellOrderExecuted(changetype<LimitSellOrderExecuted>(log));

    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'EXECUTED');
    assert.assertTrue(MirrorLimitOrder.load(SELL_ORDER + '1')!.minUsdcOut === null);
  });

  test('a sell execution whose keeper call names the order twice leaves the terms empty', () => {
    setSellOrder(100, 50);
    failSellExecution();
    const log = sellExecutedLog();
    const otherUser = '2222222222222222222222222222222222222222';
    log.transaction.input = Bytes.fromHexString(SELL_EXECUTION_CALL.replace(otherUser, USER.toHex().slice(2)));
    handleLimitSellOrderExecuted(changetype<LimitSellOrderExecuted>(log));

    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'EXECUTED');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'executedAmount', '40');
    assert.assertTrue(MirrorLimitOrder.load(SELL_ORDER + '1')!.minUsdcOut === null);
  });

  test('a buy execution closes the order with the terms of its entry in the keeper call', () => {
    handleLimitBuyOrderSet(changetype<LimitBuyOrderSet>(orderLog(5000000, 50)));
    const log = mockLog(
      [address('user', USER), address('vault', VAULT), uint('usdcAmount', BigInt.fromI32(5000000))],
      KEEPER
    );
    log.transaction.input = Bytes.fromHexString(BUY_EXECUTION_CALL);
    handleLimitBuyOrderExecuted(changetype<LimitBuyOrderExecuted>(log));

    assert.fieldEquals('MirrorLimitOrder', BUY_ORDER + '1', 'status', 'EXECUTED');
    assert.fieldEquals('MirrorLimitOrder', BUY_ORDER + '1', 'executedAmount', '5000000');
    assert.fieldEquals('MirrorLimitOrder', BUY_ORDER + '1', 'minShares', '4000000000000000000');
    assert.fieldEquals('MirrorLimitOrder', BUY_ORDER + '1', 'executionDeadline', '1800000000');
    assert.fieldEquals('MirrorLimitOrder', BUY_ORDER + '1', 'bridgeFeeBps', '14');
    assert.assertTrue(MirrorLimitOrder.load(BUY_ORDER + '1')!.feePaid === null);
    assert.assertTrue(MirrorLimitOrder.load(BUY_ORDER + '1')!.guid === null);
  });

  test('a deletion is the keeper’s only while the sender is an authorized keeper, and the next order is a new one', () => {
    setKeeper(true);
    setSellOrder(100, 50);
    deleteSellOrder(KEEPER);
    setSellOrder(100, 50);
    deleteSellOrder(USER);
    setKeeper(false);
    setSellOrder(100, 50);
    deleteSellOrder(KEEPER);

    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '1', 'status', 'DELETED_BY_KEEPER');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '2', 'status', 'DELETED_BY_USER');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '3', 'status', 'DELETED_BY_USER');
    assert.fieldEquals('MirrorLimitOrder', SELL_ORDER + '2', 'modificationCount', '0');
    assert.entityCount('MirrorAuthorizedCallerSet', 2);
    assert.fieldEquals('MirrorLimitOrderKeeper', KEEPER.toHex(), 'authorized', 'false');
  });

  test('an ownership transfer sets the manager’s owner', () => {
    handleOwnershipTransferred(
      changetype<OwnershipTransferred>(
        mockLog([address('previousOwner', Address.zero()), address('newOwner', USER)], USER)
      )
    );

    assert.fieldEquals('MirrorLimitOrderManager', MANAGER.toHex(), 'owner', USER.toHex());
    assert.entityCount('MirrorOwnershipTransferred', 1);
  });
});
