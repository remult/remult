import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  Entity,
  Fields,
  InMemoryDataProvider,
  Relations,
  Remult,
  getEntityRef,
} from '../../core'

@Entity('loadedToManyCustomers')
class Customer {
  @Fields.integer()
  id = 0
  @Relations.toMany<Customer, Order>(() => Order, 'customerId')
  orders?: Order[]
}

@Entity('loadedToManyOrders')
class Order {
  @Fields.integer()
  id = 0
  @Fields.integer()
  customerId = 0
}

describe('Remult.loadedToMany', () => {
  class Wrapped<T> extends Array<T> {}
  const original = Remult.loadedToMany

  const seeded = async () => {
    const remult = new Remult(new InMemoryDataProvider())
    await remult.repo(Customer).insert({ id: 1 })
    await remult.repo(Order).insert({ id: 1, customerId: 1 })
    return remult
  }

  beforeEach(() => {
    Remult.loadedToMany = (rows) => Wrapped.from(rows)
  })

  afterEach(() => {
    Remult.loadedToMany = original
  })

  it('wraps an included to-many', async () => {
    const remult = await seeded()

    const customer = await remult
      .repo(Customer)
      .findIdOrThrow(1, { include: { orders: true } })

    expect(customer.orders).toBeInstanceOf(Wrapped)
  })

  it('wraps a to-many loaded from its field', async () => {
    const remult = await seeded()
    const customer = await remult.repo(Customer).findIdOrThrow(1)

    await getEntityRef(customer).fields.orders.load()

    expect(customer.orders).toBeInstanceOf(Wrapped)
  })

  it('wraps a to-many read from JSON', async () => {
    const remult = await seeded()
    const repo = remult.repo(Customer)
    const loaded = await repo.findIdOrThrow(1, { include: { orders: true } })

    const customer = repo.fromJson(repo.toJson(loaded))

    expect(customer.orders).toBeInstanceOf(Wrapped)
  })

  it('leaves a to-many a plain array when no hook is set', async () => {
    Remult.loadedToMany = undefined
    const remult = await seeded()

    const customer = await remult
      .repo(Customer)
      .findIdOrThrow(1, { include: { orders: true } })

    expect(customer.orders).not.toBeInstanceOf(Wrapped)
  })
})
