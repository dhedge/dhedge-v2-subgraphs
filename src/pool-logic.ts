import { dataSource, BigInt, Address, store } from '@graphprotocol/graph-ts';
import {
  Deposit as DepositEvent,
  EntryFeeMinted as EntryFeeMintedEvent,
  ExitFeeMinted as ExitFeeMintedEvent,
  ReferralFeeMinted as ReferralFeeMintedEvent,
  ManagerFeeMinted as ManagerFeeMintedEvent,
  TransactionExecuted as TransactionExecutedEvent,
  Transfer as TransferEvent,
  Withdrawal as WithdrawalEvent,
  PoolLogic,
} from '../generated/templates/PoolLogic/PoolLogic';
import {
  getWithdrawalInvestorFieldFixBlock,
  instantiateInvestment,
  instantiatePool,
  ZERO_ADDRESS
} from './helpers';
import {
  Deposit,
  ManagerFeeMinted,
  TransactionExecuted,
  Transfer,
  Withdrawal,
  Investor,
  EntryFeeMinted,
  ExitFeeMinted,
  ReferralFeeMinted,
  Investment,
  Pool,
  _ReferralFeeMintedCache,
  _ReferralFeeCounter,
} from '../generated/schema';
import { log } from "@graphprotocol/graph-ts/index";
import { getDaoAddress } from "./addresses";
import { WithdrawalVault } from "../generated/templates/PoolLogic/WithdrawalVault";

export function handleDeposit(event: DepositEvent): void {
  let entity = new Deposit(
    event.transaction.hash.toHex() + '-' + event.logIndex.toString()
  );
  let id = dataSource.address().toHexString();
  let pool = instantiatePool(id, event.params.fundAddress, event);
  pool.save();

  let investorAddress = event.params.investor.toHexString();
  let investor = Investor.load(investorAddress);
  if (!investor) {
    investor = new Investor(investorAddress);
    investor.investorAddress = event.params.investor;
  }
  investor.save();

  let investmentId = investorAddress + event.params.fundAddress.toHexString();
  let investment = instantiateInvestment(investmentId, event.params.investor, event.params.fundAddress);
  if (investment.investorBalance.equals(BigInt.zero()) && !event.params.totalInvestorFundTokens.equals(BigInt.zero())) {
    investment.positionOpenTimestamp = event.block.timestamp;
  }
  investment.investorBalance = event.params.totalInvestorFundTokens;
  investment.save();

  entity.managerName = pool.managerName;
  entity.poolName = pool.name;
  entity.pool = pool.id;
  entity.manager = pool.manager;
  entity.totalSupply = event.params.totalSupply;
  entity.uniqueInvestor = investor.id;
  entity.fundAddress = event.params.fundAddress;
  entity.investor = event.params.investor;
  entity.assetDeposited = event.params.assetDeposited;
  entity.valueDeposited = event.params.valueDeposited;
  entity.fundTokensReceived = event.params.fundTokensReceived;
  entity.totalInvestorFundTokens = event.params.totalInvestorFundTokens;
  entity.fundValue = event.params.fundValue;
  entity.time = event.params.time;
  entity.blockNumber = event.block.number.toI32();
  entity.save();

  // sync with ReferralFeeMinted
  let counterBase = event.transaction.hash.toHex() + '-' + event.address.toHexString();
  let depositCounterId = counterBase + '-deposit';
  let depositCounter = _ReferralFeeCounter.load(depositCounterId);
  if (!depositCounter) {
    depositCounter = new _ReferralFeeCounter(depositCounterId);
    depositCounter.count = 0;
  }
  let depositIndex = depositCounter.count;

  let cacheId = counterBase + '-' + depositIndex.toString();
  let referralCache = _ReferralFeeMintedCache.load(cacheId);
  if (referralCache) {
    // This Deposit has a matching ReferralFeeMinted
    // update referred field
    let referralEntity = ReferralFeeMinted.load(referralCache.entityId);
    if (referralEntity) {
      referralEntity.referred = event.params.investor;
      referralEntity.save();
    }
    store.remove('_ReferralFeeMintedCache', cacheId);
    depositCounter.count = depositIndex + 1;

    // clean up counters if all referral-deposit pairs have been matched
    let referralCounterId = counterBase + '-referral';
    let referralCounter = _ReferralFeeCounter.load(referralCounterId);
    if (referralCounter && depositCounter.count == referralCounter.count) {
      store.remove('_ReferralFeeCounter', depositCounterId);
      store.remove('_ReferralFeeCounter', referralCounterId);
    } else {
      depositCounter.save();
    }
  }
}

export function handleManagerFeeMinted(event: ManagerFeeMintedEvent): void {
  let entity = new ManagerFeeMinted(
    event.transaction.hash.toHex() + '-' + event.logIndex.toString()
  );
  entity.pool = event.params.pool;
  entity.manager = event.params.manager;
  entity.available = event.params.available;
  entity.daoFee = event.params.daoFee;
  entity.managerFee = event.params.managerFee;
  entity.tokenPriceAtLastFeeMint = event.params.tokenPriceAtLastFeeMint;
  entity.block = event.block.number.toI32();
  entity.blockTimestamp = event.block.timestamp;

  let poolContract = PoolLogic.bind(event.params.pool);
  let tryPoolTokenPrice = poolContract.try_tokenPrice();
  if (tryPoolTokenPrice.reverted) {
    log.info(
        'pool token price was reverted in tx hash: {} at blockNumber: {}',
        [event.transaction.hash.toHex(), event.block.number.toString()]
    );
  } else {
    entity.tokenPriceAtFeeMint = tryPoolTokenPrice.value;
  }

  entity.save();
}

export function handleTransactionExecuted(
  event: TransactionExecutedEvent
): void {
  let entity = new TransactionExecuted(
    event.transaction.hash.toHex() + '-' + event.logIndex.toString()
  );
  let id = dataSource.address().toHexString();
  // A trade copies only the pool's names, so it reads the stored pool without contract calls.
  // handleManagerUpdated keeps managerName current for vaults from PoolFactoryMoonlight;
  // vaults from the older PoolFactory refresh it on deposits and withdrawals.
  let pool = Pool.load(id);
  if (!pool) {
    pool = instantiatePool(id, event.params.pool, event);
    pool.save();
  }

  entity.managerName = pool.managerName;
  entity.poolName = pool.name;
  entity.pool = event.params.pool;
  entity.manager = event.params.manager;
  entity.transactionType = event.params.transactionType;
  entity.time = event.params.time;
  entity.blockNumber = event.block.number.toI32();
  entity.logIndex = event.logIndex.toI32();
  entity.save();
}

export function handleTransfer(event: TransferEvent): void {
  let entity = new Transfer(
    event.transaction.hash.toHex() + '-' + event.logIndex.toString()
  );
  entity.from = event.params.from;
  entity.to = event.params.to;
  entity.value = event.params.value;
  entity.address = event.address.toHexString();
  entity.block = event.block.number.toI32();
  entity.blockTimestamp = event.block.timestamp

  let poolContract = PoolLogic.bind(event.address);
  let tryPoolTokenPrice = poolContract.try_tokenPrice();
  if (tryPoolTokenPrice.reverted) {
    log.info(
        'pool token price was reverted in tx hash: {} at blockNumber: {}',
        [event.transaction.hash.toHex(), event.block.number.toString()]
    );
  } else {
    entity.tokenPrice = tryPoolTokenPrice.value;
  }

  entity.save();

  if (event.params.from.toHexString() !== "0x0000000000000000000000000000000000000000"
      && event.params.to.toHexString() !== "0x0000000000000000000000000000000000000000") {
    const investorFromAddress = event.params.from;
    const investorToAddress = event.params.to;

    let investmentFromId = investorFromAddress.toHexString() + event.address.toHexString();
    let investmentFrom = Investment.load(investmentFromId);
    if (investmentFrom) {
      let tryInvestorFromBalanceOf = poolContract.try_balanceOf(investorFromAddress);
      if (tryInvestorFromBalanceOf.reverted) {
        log.info(
            'investor pool balance was reverted in tx hash: {} at blockNumber: {}',
            [event.transaction.hash.toHex(), event.block.number.toString()]
        );
        investmentFrom.investorBalance = investmentFrom.investorBalance.minus(event.params.value);
      } else {
        if (!investmentFrom.investorBalance.equals(BigInt.zero()) && tryInvestorFromBalanceOf.value.equals(BigInt.zero())) {
          investmentFrom.positionOpenTimestamp = null;
        }
        investmentFrom.investorBalance = tryInvestorFromBalanceOf.value;
        investmentFrom.save();
      }

      let investmentToId = investorToAddress.toHexString() + event.address.toHexString();
      let investmentTo = instantiateInvestment(investmentToId, investorToAddress, event.address);
      let tryInvestorToBalanceOf = poolContract.try_balanceOf(investorToAddress);
      if (tryInvestorToBalanceOf.reverted) {
        log.info(
            'investor pool balance was reverted in tx hash: {} at blockNumber: {}',
            [event.transaction.hash.toHex(), event.block.number.toString()]
        );
        investmentTo.investorBalance = investmentTo.investorBalance.plus(event.params.value);
      } else {

        if (investmentTo.investorBalance.equals(BigInt.zero()) && !tryInvestorToBalanceOf.value.equals(BigInt.zero())) {
          investmentTo.positionOpenTimestamp = event.block.timestamp;
        }
        investmentTo.investorBalance = tryInvestorToBalanceOf.value;
        investmentTo.save();
      }
    }
  }
}

export function handleWithdrawal(event: WithdrawalEvent): void {
  let entity = new Withdrawal(
    event.transaction.hash.toHex() + '-' + event.logIndex.toString()
  );
  let poolId = dataSource.address().toHexString();
  let pool = instantiatePool(poolId, event.params.fundAddress, event);
  pool.save();

  let poolContract = PoolLogic.bind(event.params.fundAddress);

  let investorAddress: Address;
  if (event.params.time.lt(getWithdrawalInvestorFieldFixBlock())) {
    // use this address instead of event.params.investor to avoid incorrect address mapping
    // when using 3rd party contracts like EasySwapper
    investorAddress =  event.transaction.from;

    if (event.transaction.from !== event.params.investor) {
      const potentialInvestorAddress = event.params.investor;
      const potentialInvestorBalance = poolContract.balanceOf(potentialInvestorAddress);
      let investmentId = potentialInvestorAddress.toHexString() + event.params.fundAddress.toHexString();
      let investment = Investment.load(investmentId);
      if (investment) {
        if (!investment.investorBalance.equals(BigInt.zero()) && potentialInvestorBalance.equals(BigInt.zero())) {
          investment.positionOpenTimestamp = null;
        }

        investment.investorBalance = potentialInvestorBalance;
        investment.save();
      }
    }
  } else {
    investorAddress = event.params.investor;

    const withdrawalVaultContract = WithdrawalVault.bind(investorAddress);
    let tryDepositor = withdrawalVaultContract.try_depositor();
    if (tryDepositor.reverted) {
      log.info(
       'tryDepositor for withdrawalVaultContract was reverted in tx hash: {} at blockNumber: {}',
        [event.transaction.hash.toHex(), event.block.number.toString()]
      );
    } else if (tryDepositor.value && !tryDepositor.value.equals(ZERO_ADDRESS)) {
      investorAddress = tryDepositor.value;
    }
  }

  let investor = Investor.load(investorAddress.toHexString());
  if (!investor) {
    investor = new Investor(investorAddress.toHexString());
    investor.investorAddress = investorAddress;
  }
  investor.save();

  entity.pool = pool.id;
  entity.manager = pool.manager;
  entity.managerName = pool.managerName;
  entity.poolName = pool.name;
  entity.totalSupply = event.params.totalSupply;
  entity.uniqueInvestor = investor.id;
  entity.fundAddress = event.params.fundAddress;
  entity.investor = investorAddress;
  entity.valueWithdrawn = event.params.valueWithdrawn;
  entity.fundTokensWithdrawn = event.params.fundTokensWithdrawn;
  entity.fundValue = event.params.fundValue;
  entity.time = event.params.time;
  entity.block = event.block.number.toI32();

  let tryBalanceOf = poolContract.try_balanceOf(investorAddress);
  if (tryBalanceOf.reverted) {
    log.info(
        'investor pool balance was reverted in tx hash: {} at blockNumber: {}',
        [event.transaction.hash.toHex(), event.block.number.toString()]
    );
  } else {
    entity.totalInvestorFundTokens = tryBalanceOf.value;
    let investmentId = investorAddress.toHexString() + event.params.fundAddress.toHexString();
    let investment = Investment.load(investmentId);
    if (investment) {
      if (!investment.investorBalance.equals(BigInt.zero()) && tryBalanceOf.value.equals(BigInt.zero())) {
        investment.positionOpenTimestamp = null;
      }
      investment.investorBalance = tryBalanceOf.value;
      investment.save();
    }
  }

  entity.save();
}

export function handleEntryFeeMinted(event: EntryFeeMintedEvent): void {
  if (getDaoAddress().equals(event.params.recipient)) {
    let entity = new ManagerFeeMinted(
        event.transaction.hash.toHex() + '-' + event.logIndex.toString()
    );
    entity.pool = event.address;
    entity.manager = ZERO_ADDRESS;
    entity.available = BigInt.zero();
    entity.daoFee = event.params.entryFeeAmount;
    entity.managerFee = BigInt.zero();
    entity.tokenPriceAtLastFeeMint = BigInt.zero();
    entity.block = event.block.number.toI32();
    entity.blockTimestamp = event.block.timestamp;

    let poolContract = PoolLogic.bind(event.address);
    let tryPoolTokenPrice = poolContract.try_tokenPrice();
    if (tryPoolTokenPrice.reverted) {
      log.info(
          'pool token price was reverted in tx hash: {} at blockNumber: {}',
          [event.transaction.hash.toHex(), event.block.number.toString()]
      );
    } else {
      entity.tokenPriceAtFeeMint = tryPoolTokenPrice.value;
    }

    entity.save();
  } else {
    let entity = new EntryFeeMinted(
        event.transaction.hash.toHex() + '-' + event.logIndex.toString()
    );

    entity.pool = event.address;
    entity.managerAddress = event.params.recipient;
    entity.entryFeeAmount = event.params.entryFeeAmount;
    entity.time = event.block.timestamp;
    entity.blockNumber = event.block.number.toI32();

    let poolContract = PoolLogic.bind(event.address);
    let tryPoolTokenPrice = poolContract.try_tokenPrice();
    if (tryPoolTokenPrice.reverted) {
      log.info(
          'pool token price was reverted in tx hash: {} at blockNumber: {}',
          [event.transaction.hash.toHex(), event.block.number.toString()]
      );
    } else {
      entity.tokenPrice = tryPoolTokenPrice.value;
    }

    entity.save();
  }
}

export function handleExitFeeMinted(event: ExitFeeMintedEvent): void {
  if (getDaoAddress().equals(event.params.recipient)) {
    let entity = new ManagerFeeMinted(
        event.transaction.hash.toHex() + '-' + event.logIndex.toString()
    );
    entity.pool = event.address;
    entity.manager = ZERO_ADDRESS;
    entity.available = BigInt.zero();
    entity.daoFee = event.params.exitFeeAmount;
    entity.managerFee = BigInt.zero();
    entity.tokenPriceAtLastFeeMint = BigInt.zero();
    entity.block = event.block.number.toI32();
    entity.blockTimestamp = event.block.timestamp;

    let poolContract = PoolLogic.bind(event.address);
    let tryPoolTokenPrice = poolContract.try_tokenPrice();
    if (tryPoolTokenPrice.reverted) {
      log.info(
          'pool token price was reverted in tx hash: {} at blockNumber: {}',
          [event.transaction.hash.toHex(), event.block.number.toString()]
      );
    } else {
      entity.tokenPriceAtFeeMint = tryPoolTokenPrice.value;
    }

    entity.save();
  } else {
    let entity = new ExitFeeMinted(
        event.transaction.hash.toHex() + '-' + event.logIndex.toString()
    );

    entity.pool = event.address;
    entity.managerAddress = event.params.recipient;
    entity.exitFeeAmount = event.params.exitFeeAmount;
    entity.time = event.block.timestamp;
    entity.blockNumber = event.block.number.toI32();

    let poolContract = PoolLogic.bind(event.address);
    let tryPoolTokenPrice = poolContract.try_tokenPrice();
    if (tryPoolTokenPrice.reverted) {
      log.info(
          'pool token price was reverted in tx hash: {} at blockNumber: {}',
          [event.transaction.hash.toHex(), event.block.number.toString()]
      );
    } else {
      entity.tokenPrice = tryPoolTokenPrice.value;
    }

    entity.save();
  }
}

export function handleReferralFeeMinted(event: ReferralFeeMintedEvent): void {
  let entityId = event.transaction.hash.toHex() + '-' + event.logIndex.toString();
  let entity = new ReferralFeeMinted(entityId);

  entity.pool = event.address;
  entity.referrer = event.params.referrer;
  entity.amount = event.params.amount;
  entity.transactionHash = event.transaction.hash;
  entity.time = event.block.timestamp;
  entity.blockNumber = event.block.number.toI32();

  // sync with Deposit
  // ReferralFeeMinted is always handled before its paired Deposit
  let counterBase = event.transaction.hash.toHex() + '-' + event.address.toHexString();
  let referralCounterId = counterBase + '-referral';
  let referralCounter = _ReferralFeeCounter.load(referralCounterId);
  if (!referralCounter) {
    referralCounter = new _ReferralFeeCounter(referralCounterId);
    referralCounter.count = 0;
  }
  let referralIndex = referralCounter.count;
  referralCounter.count = referralIndex + 1;
  referralCounter.save();

  // save cache so the next matching handleDeposit can update referred
  let cacheId = counterBase + '-' + referralIndex.toString();
  let referralCache = new _ReferralFeeMintedCache(cacheId);
  referralCache.entityId = entityId;
  referralCache.save();

  let poolContract = PoolLogic.bind(event.address);
  let tryPoolTokenPrice = poolContract.try_tokenPrice();
  if (tryPoolTokenPrice.reverted) {
    log.info(
      'pool token price was reverted in tx hash: {} at blockNumber: {}',
      [event.transaction.hash.toHex(), event.block.number.toString()]
    );
  } else {
    entity.tokenPrice = tryPoolTokenPrice.value;
  }

  entity.save();
}
