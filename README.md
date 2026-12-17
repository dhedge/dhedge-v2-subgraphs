# dHEDGE V2 Subgraphs

## Prerequisites

- [Node.js LTS](https://nodejs.org/en/download/)
- [Yarn 1](https://classic.yarnpkg.com/en/docs/getting-started)

## Setup

### Install Dependencies

`yarn`

### Development

`cp .env.example .env`

`yarn prepare:<network>` to check no errors present after making code changes

## Deployment

1. Sign in to https://thegraph.com/hosted-service with your GitHub account
2. Go to My Dashboard, select `dHEDGE DAO` account
3. Copy your `ACCESS TOKEN` and paste it into `.env`
4. `yarn deploy:<network>` to deploy updated subgraph

## Mirror limit orders

A separate subgraph (`manifests/mirror-arbitrum.subgraph.yaml`, `schema.mirror.graphql`) indexes every event of `MirrorLimitOrderManager`, the contract that holds limit sell and limit buy orders for mirror tokens on a mirror chain.

- `MirrorLimitOrder` is one order from placement to execution or deletion: its terms, its status, the fee a new sell paid and what its execution traded. A sell's `guid` is the LayerZero guid that the redeem handler's events on HyperEVM index.
- `MirrorLimitOrderEvent` is one log about an order (`PLACED`, `MODIFIED`, `EXECUTED`, `EXECUTION_FAILED`, `DELETED`), with the terms it set or the revert data of a failed execution.
- The keeper's terms of an execution (`minUsdcOut`, `bridgeFee`, `nativeFee`, `minShares`, `bridgeFeeBps`, `executionDeadline`) are in no event. They are decoded from the call data of the keeper's transaction.

The manifest's address is `MirrorLimitOrderManagerProxy` from `publish/arbitrum/prod/versions.json` in dhedge-v2, and its start block is the block that proxy was deployed in.

`yarn prepare:mirror-arbitrum` generates the types and builds. `yarn test:mirror` also runs the Matchstick tests in `tests/`. `generated/` holds the types of the network prepared last.

A user's orders, newest first:

```graphql
{
  mirrorLimitOrders(where: { user: "0x…" }, orderBy: timeCreated, orderDirection: desc) {
    id
    side
    vault
    status
    amount
    lowerPriceD18
    upperPriceD18
    executedAmount
    guid
    timeCreated
    timeClosed
    transactionHashClosed
    events(orderBy: time) {
      type
      time
      transactionHash
      reason
    }
  }
}
```
